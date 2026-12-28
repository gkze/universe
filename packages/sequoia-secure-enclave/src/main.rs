//! `sq-secure-enclave`: creates keys in the Apple Secure Enclave for use with
//! Sequoia.
//!
//! The key store's `secure-enclave` backend uses a key once two things exist:
//! its blob in the backend's directory (`<key store>/secure-enclave/*.key`),
//! and an OpenPGP certificate that contains the key, in the certificate store.
//! `generate` saves the blob and writes the certificate to standard output,
//! for `sq cert import`. The certificate is a minimal one: the Secure Enclave
//! key as its primary key, flagged for signing, with a direct key signature
//! and no user IDs. It exists so that `sq` can find the key; bind the key to
//! your certificate with `sq key subkey bind`.

use std::fs;
use std::io::{self, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime};

use anyhow::{Context, anyhow};
use clap::{Parser, Subcommand};
use openpgp::packet::signature::SignatureBuilder;
use openpgp::serialize::Serialize;
use openpgp::types::{KeyFlags, SignatureType};
use openpgp::{Cert, Packet, Result};
use sequoia_directories::{Component, Home};
use sequoia_openpgp as openpgp;
use sequoia_secure_enclave as secure_enclave;

/// The key store backend's directory, inside the key store's.
const BACKEND_DIR: &str = "secure-enclave";

#[derive(Debug, Parser)]
#[command(version, about)]
struct Cli {
    /// Use DIR as Sequoia's home directory, as `sq --home` does.
    #[arg(long, value_name = "DIR", global = true)]
    home: Option<PathBuf>,

    #[command(subcommand)]
    command: Command,
}

#[derive(Debug, Subcommand)]
enum Command {
    /// Create a signing key in this Mac's Secure Enclave.
    ///
    /// Saves the key for the key store and writes a certificate for it to
    /// standard output; import that with `sq cert import`. Asks for Touch ID
    /// once, to sign the certificate. Then bind the key to your certificate:
    /// `sq key subkey bind --cert-file KEY --key FINGERPRINT --can-sign
    /// --output NEW-KEY`.
    Generate,
}

/// `time` without its sub-second part: OpenPGP timestamps are whole seconds.
fn whole_seconds(time: SystemTime) -> Result<SystemTime> {
    let since_epoch = time.duration_since(SystemTime::UNIX_EPOCH)?;
    Ok(SystemTime::UNIX_EPOCH + Duration::from_secs(since_epoch.as_secs()))
}

/// Monotonic per-process counter ensuring unique temporary filenames even
/// within the same nanosecond.
static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Removes `path`, reporting any cleanup failure under `label` without masking
/// `primary`.
fn remove_file_preserving(path: &Path, label: &str, primary: Result<()>) -> Result<()> {
    match (primary, fs::remove_file(path)) {
        (Ok(()), Ok(())) => Ok(()),
        (Ok(()), Err(cleanup_err)) => {
            Err(cleanup_err).with_context(|| format!("removing {label} {}", path.display()))
        }
        (Err(primary_err), Ok(())) => Err(primary_err),
        (Err(primary_err), Err(cleanup_err)) => Err(anyhow!(
            "{primary_err:#}; also failed to remove {label} {}: {cleanup_err}",
            path.display()
        )),
    }
}

/// Atomically writes `blob` to `path` with mode `0600` without overwriting an
/// existing file. Cleans up its temporary file on error and fsyncs the parent
/// directory after linking.
fn save_blob(path: &Path, blob: &[u8]) -> Result<()> {
    let nanos = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let seq = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let tmp = path.with_extension(format!("key.tmp.{}.{nanos}.{seq}", std::process::id()));

    // Create exclusively first so `AlreadyExists` cannot remove an existing
    // file.
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&tmp)
        .with_context(|| format!("creating temporary file for {}", path.display()))?;

    let write_res = (|| -> io::Result<()> {
        file.write_all(blob)?;
        file.sync_all()
    })()
    .with_context(|| format!("saving {}", path.display()));
    drop(file);
    if write_res.is_err() {
        return remove_file_preserving(&tmp, "temporary file", write_res);
    }

    let link_res = fs::hard_link(&tmp, path).with_context(|| format!("saving {}", path.display()));
    if link_res.is_err() {
        return remove_file_preserving(&tmp, "temporary file", link_res);
    }

    // `hard_link` succeeded, so `path` was newly created by us (never existed
    // before). If temp cleanup or directory fsync fails, remove `path` so a
    // failed `generate` doesn't leave an orphaned `.key` blob behind.
    if let Err(err) = remove_file_preserving(&tmp, "temporary file", Ok(())) {
        return remove_file_preserving(path, "key blob", Err(err));
    }

    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let sync_res = fs::File::open(parent)
        .and_then(|dir| dir.sync_all())
        .with_context(|| format!("syncing directory {}", parent.display()));
    if sync_res.is_err() {
        return remove_file_preserving(path, "key blob", sync_res);
    }
    Ok(())
}

/// Creates a key, signs its certificate (asking for Touch ID first so a
/// cancelled prompt leaves no orphaned blob on disk), saves its blob
/// atomically in the backend's directory, and returns its certificate.
fn generate(home: &Home) -> Result<Cert> {
    let dir = home.data_dir(Component::Keystore).join(BACKEND_DIR);
    fs::create_dir_all(&dir).with_context(|| format!("creating {}", dir.display()))?;

    let key = secure_enclave::Key::generate()?;
    let creation_time = whole_seconds(SystemTime::now())?;
    let public = key.openpgp_key(creation_time)?;
    let fingerprint = public.fingerprint();
    let blob = key.blob().to_vec();

    let mut signer = secure_enclave::Signer::new(key, public.clone())?;
    let primary = public.role_into_primary();
    let signature = SignatureBuilder::new(SignatureType::DirectKey)
        .set_signature_creation_time(creation_time)?
        .set_key_flags(KeyFlags::empty().set_signing())?
        .sign_direct_key(&mut signer, &primary)?;
    let cert =
        Cert::from_packets(vec![Packet::from(primary), Packet::from(signature)].into_iter())?;

    // Save the blob before emitting the certificate to stdout: without it the
    // certificate is useless, and signing first ensures a cancelled Touch ID
    // prompt leaves no orphaned `.key` file behind.
    let path = dir.join(format!("{fingerprint}.key"));
    save_blob(&path, &blob)?;
    Ok(cert)
}

fn main() -> Result<()> {
    let cli = Cli::parse();
    let home = Home::new(cli.home)?;
    match cli.command {
        Command::Generate => {
            let cert = generate(&home)?;
            cert.armored().serialize(&mut io::stdout().lock())?;
            let fingerprint = cert.fingerprint();
            let mut err = io::stderr().lock();
            writeln!(err, "Created {fingerprint} in the Secure Enclave.")?;
            writeln!(
                err,
                "Import its certificate (written to standard output) with"
            )?;
            writeln!(err, "`sq cert import`, then bind it to your certificate:")?;
            writeln!(
                err,
                "  sq key subkey bind --cert-file KEY --key {fingerprint} --can-sign --output NEW-KEY"
            )?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::PermissionsExt;

    use super::*;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(label: &str) -> Result<Self> {
            let nanos = SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map_or(0, |d| d.as_nanos());
            let seq = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!(
                "sq-secure-enclave-test-{label}-{}-{nanos}-{seq}",
                std::process::id()
            ));
            fs::create_dir(&dir)?;
            Ok(Self(dir))
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn whole_seconds_truncates_subseconds() -> Result<()> {
        let time = SystemTime::UNIX_EPOCH + Duration::new(1_700_000_000, 987_654_321);
        let truncated = whole_seconds(time)?;
        assert_eq!(
            truncated,
            SystemTime::UNIX_EPOCH + Duration::from_secs(1_700_000_000)
        );
        Ok(())
    }

    #[test]
    fn whole_seconds_rejects_pre_epoch() {
        let before_epoch = SystemTime::UNIX_EPOCH - Duration::from_secs(1);
        assert!(whole_seconds(before_epoch).is_err());
    }

    #[test]
    fn save_blob_creates_mode_0600_and_cleans_up_temp() -> Result<()> {
        let dir = TempDir::new("create")?;
        let target = dir.path().join("test.key");
        let payload = b"opaque-enclave-blob";

        save_blob(&target, payload)?;

        assert_eq!(fs::read(&target)?, payload);
        let mode = fs::metadata(&target)?.permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);

        let entries: Vec<_> = fs::read_dir(dir.path())?
            .map(|entry| entry.map(|e| e.file_name()))
            .collect::<io::Result<_>>()?;
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0], "test.key");
        Ok(())
    }

    #[test]
    fn concurrent_saves_publish_one_complete_blob_and_preserve_foreign_files() -> Result<()> {
        let dir = TempDir::new("concurrent")?;
        let target = dir.path().join("shared.key");
        let foreign = dir.path().join("shared.key.tmp.foreign");
        fs::write(&foreign, b"unrelated")?;
        let barrier = std::sync::Barrier::new(2);
        let publish = |byte| {
            let payload = vec![byte; 8192];
            let _ = barrier.wait();
            save_blob(&target, &payload).map(|()| payload)
        };
        let (first, second) = std::thread::scope(|scope| {
            let other = scope.spawn(|| publish(1));
            (publish(2), other.join())
        });
        let second = second.map_err(|_| anyhow!("publisher panicked"))?;
        assert_ne!(first.is_ok(), second.is_ok());
        assert_eq!(fs::read(&target)?, first.or(second)?);
        assert_eq!(fs::read(&foreign)?, b"unrelated");
        assert_eq!(fs::read_dir(dir.path())?.count(), 2);
        Ok(())
    }

    #[test]
    fn save_blob_refuses_overwrite_and_cleans_up_temp() -> Result<()> {
        let dir = TempDir::new("no-overwrite")?;
        let target = dir.path().join("existing.key");
        save_blob(&target, b"first")?;

        let second = save_blob(&target, b"second");
        assert!(second.is_err());
        assert_eq!(fs::read(&target)?, b"first");

        let entries: Vec<_> = fs::read_dir(dir.path())?
            .map(|entry| entry.map(|e| e.file_name()))
            .collect::<io::Result<_>>()?;
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0], "existing.key");
        Ok(())
    }

    #[test]
    fn remove_file_preserving_keeps_primary_error_and_label_when_cleanup_fails() -> Result<()> {
        let dir = TempDir::new("cleanup")?;
        let missing = dir.path().join("does-not-exist.tmp");
        let Err(err) =
            remove_file_preserving(&missing, "temporary file", Err(anyhow!("primary failure")))
        else {
            return Err(anyhow!("expected remove_file_preserving to return Err"));
        };
        let message = err.to_string();
        assert!(message.contains("primary failure"));
        assert!(message.contains("also failed to remove temporary file"));

        let missing_key = dir.path().join("missing.key");
        let Err(key_err) =
            remove_file_preserving(&missing_key, "key blob", Err(anyhow!("sync failed")))
        else {
            return Err(anyhow!("expected remove_file_preserving to return Err"));
        };
        let key_message = key_err.to_string();
        assert!(key_message.contains("sync failed"));
        assert!(key_message.contains("also failed to remove key blob"));
        Ok(())
    }

    #[test]
    fn save_blob_fails_cleanly_in_missing_directory_without_orphans() -> Result<()> {
        let dir = TempDir::new("missing-parent")?;
        let missing_parent = dir.path().join("no-such-dir");
        let target = missing_parent.join("orphan.key");

        assert!(save_blob(&target, b"blob").is_err());
        assert!(!missing_parent.exists());
        Ok(())
    }
}
