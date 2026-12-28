//! Preserve the card agent's authentication and PIN handling. Each SSH
//! signature belongs to one requested key. Only the client can try another.

mod protocol;
mod route;

use std::fs;
use std::io::{ErrorKind, Write as _};
use std::os::unix::fs::{FileTypeExt as _, MetadataExt as _, PermissionsExt as _};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, UNIX_EPOCH};

use anyhow::{Context as _, Result, ensure};
use clap::Parser;
use protocol::{Identity, answer, identities, public_key, read, sign_request, signature, write};
use sequoia_directories::{Component, Home};
use sequoia_openpgp::{Fingerprint, types::HashAlgorithm};
use sequoia_secure_enclave::{Key, POINT_LEN, openpgp_key};
use sha2::{Digest as _, Sha256};
use tokio::{
    net::{UnixListener, UnixStream},
    sync::Mutex,
    time::timeout,
};

#[derive(Debug, Parser)]
struct Options {
    /// `OpenPGP` authentication subkey fingerprint.
    #[arg(long)]
    fingerprint: Fingerprint,
    /// `OpenPGP` creation time in Unix seconds, covered by the fingerprint.
    #[arg(long)]
    created: u32,
    #[arg(long)]
    socket: PathBuf,
    #[arg(long)]
    cards: PathBuf,
    /// Offer this backup card after Touch ID.
    #[arg(long)]
    backup_card: Option<String>,
}

#[derive(Clone)]
struct Agent {
    key_file: Arc<PathBuf>,
    options: Arc<Options>,
    prompt: Arc<Mutex<()>>,
}

fn identity(options: &Options, point: &[u8; POINT_LEN]) -> Result<Identity> {
    let created = UNIX_EPOCH + Duration::from_secs(options.created.into());
    ensure!(
        openpgp_key(point, created)?.fingerprint() == options.fingerprint,
        "Secure Enclave authentication key mismatch"
    );
    Ok(Identity {
        credential: public_key(point)?,
        comment: b"Secure Enclave (Touch ID)".to_vec(),
    })
}

fn key_file(options: &Options) -> Result<PathBuf> {
    let file = Home::new(None)?
        .data_dir(Component::Keystore)
        .join("secure-enclave")
        .join(format!("{}.key", options.fingerprint.to_hex()));
    Ok(file)
}

// Revalidate on every request, including after key removal or replacement.
fn load(options: &Options, file: &Path) -> Result<(Identity, Key)> {
    let key = Key::from_blob(fs::read(file)?);
    Ok((identity(options, &key.public_point()?)?, key))
}

fn list_reply(
    cards: Result<Vec<Identity>>,
    enclave: Result<Identity>,
    backup: Option<&str>,
) -> Result<Vec<u8>> {
    if cards.is_err() {
        let _ = writeln!(std::io::stderr(), "Card identity listing unavailable");
    }
    if enclave.is_err() {
        let _ = writeln!(std::io::stderr(), "Enclave identity unavailable");
    }
    ensure!(
        cards.is_ok() || enclave.is_ok(),
        "no identity provider available"
    );
    answer(&ordered(cards.unwrap_or_default(), enclave.ok(), backup))
}

impl Agent {
    async fn forward(&self, request: &[u8]) -> Result<Vec<u8>> {
        let mut cards = UnixStream::connect(&self.options.cards).await?;
        write(&mut cards, request).await?;
        read(&mut cards).await
    }

    async fn handle(&self, request: &[u8]) -> Result<Vec<u8>> {
        match request {
            [protocol::LIST] => {
                let cards = timeout(Duration::from_secs(5), self.forward(request))
                    .await
                    .context("card request timed out")
                    .and_then(|reply| reply)
                    .and_then(|reply| identities(&reply));
                let enclave = load(&self.options, &self.key_file).map(|(id, _)| id);
                list_reply(cards, enclave, self.options.backup_card.as_deref())
            }
            [protocol::SIGN, body @ ..] => {
                let (credential, data, flags) = sign_request(body)?;
                let local = load(&self.options, &self.key_file)
                    .ok()
                    .map(|(id, key)| (id.credential, key));
                let key = match route::select(local, &credential, flags) {
                    route::Route::Card => return self.forward(request).await,
                    route::Route::Refuse => anyhow::bail!("unsupported ECDSA flags"),
                    route::Route::Enclave(key) => key,
                };
                let guard = self
                    .prompt
                    .clone()
                    .try_lock_owned()
                    .context("Touch ID already in use")?;
                tokio::task::spawn_blocking(move || {
                    let _guard = guard;
                    let sig = key.sign(HashAlgorithm::SHA256, &Sha256::digest(data))?;
                    signature(&sig)
                })
                .await?
            }
            [protocol::ADD_SMARTCARD, ..] => self.forward(request).await,
            _ => anyhow::bail!("unsupported agent request"),
        }
    }

    async fn serve(self, mut client: UnixStream) -> Result<()> {
        while let Ok(request) = read(&mut client).await {
            let reply = self.handle(&request).await.unwrap_or_else(|error| {
                if request.first() == Some(&protocol::SIGN) {
                    // No payloads, key blobs, PINs, or signatures in diagnostics.
                    let _ = writeln!(std::io::stderr(), "SSH signing failed: {error}");
                }
                vec![protocol::FAILURE]
            });
            write(&mut client, &reply).await?;
        }
        Ok(())
    }
}

async fn bind(path: &Path) -> Result<UnixListener> {
    let dir = fs::symlink_metadata(path.parent().context("missing socket directory")?)?;
    ensure!(
        dir.is_dir()
            && dir.uid() == rustix::process::geteuid().as_raw()
            && dir.mode().trailing_zeros() >= 6,
        "use a private socket directory"
    );
    if let Ok(entry) = fs::symlink_metadata(path) {
        ensure!(
            entry.file_type().is_socket() && entry.uid() == dir.uid(),
            "refusing to replace a foreign socket or non-socket"
        );
        match UnixStream::connect(path).await {
            Err(e) if e.kind() == ErrorKind::ConnectionRefused => fs::remove_file(path)?,
            _ => anyhow::bail!("socket already in use"),
        }
    }
    let listener = UnixListener::bind(path)?;
    fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
    Ok(listener)
}

#[tokio::main]
async fn main() -> Result<()> {
    let options = Arc::new(Options::parse());
    ensure!(
        options.socket != options.cards,
        "use separate agent sockets"
    );
    let socket = bind(&options.socket).await?;
    let agent = Agent {
        key_file: Arc::new(key_file(&options)?),
        options,
        prompt: Arc::default(),
    };
    let slots = Arc::new(tokio::sync::Semaphore::new(64));
    loop {
        let permit = slots.clone().acquire_owned().await?;
        let (client, _) = socket.accept().await?;
        let session = agent.clone();
        let _session = tokio::spawn(async move {
            let _permit = permit;
            session.serve(client).await
        });
    }
}

fn ordered(cards: Vec<Identity>, enclave: Option<Identity>, backup: Option<&str>) -> Vec<Identity> {
    let (mut primary, reserve): (Vec<_>, Vec<_>) = cards
        .into_iter()
        .partition(|card| Some(card.comment.as_slice()) != backup.map(str::as_bytes));
    primary.extend(enclave);
    primary.extend(reserve);
    let mut unique = Vec::new();
    for id in primary {
        if !unique
            .iter()
            .any(|other: &Identity| other.credential == id.credential)
        {
            unique.push(id);
        }
    }
    unique
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn card(label: &str, byte: u8) -> Identity {
        Identity {
            credential: vec![byte; 32],
            comment: label.as_bytes().to_vec(),
        }
    }

    #[test]
    fn list_distinguishes_empty_partial_and_failed_providers() -> Result<()> {
        let unavailable = || anyhow::anyhow!("unavailable");
        assert!(list_reply(Err(unavailable()), Err(unavailable()), None).is_err());
        let empty = list_reply(Ok(vec![]), Err(unavailable()), None)?;
        assert_eq!(identities(&empty)?, Vec::<Identity>::new());
        let id = card("test", 1);
        let partial = list_reply(Err(unavailable()), Ok(id.clone()), None)?;
        assert_eq!(identities(&partial)?, [id]);
        Ok(())
    }

    #[test]
    fn cards_share_one_identity_and_backup_stays_available() {
        let primary = card("primary", 1);
        let backup = card("backup", 2);
        let fallback = card("fallback", 3);
        let cards = vec![backup.clone(), primary.clone(), card("spare", 1)];
        assert_eq!(
            ordered(cards.clone(), Some(fallback.clone()), Some("backup")),
            [primary.clone(), fallback.clone(), backup.clone()]
        );
        assert_eq!(ordered(cards, None, Some("backup")), [primary, backup]);
        assert_eq!(ordered(vec![], Some(fallback.clone()), None), [fallback]);
        assert_eq!(ordered(vec![], None, None), Vec::new());
    }

    #[test]
    fn verifies_creation_time_and_public_point() -> Result<()> {
        // P-256 generator, a public test point.
        let point: [u8; POINT_LEN] = hex::decode(concat!(
            "04",
            "6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296",
            "4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5",
        ))?
        .as_slice()
        .try_into()?;
        let mut options = Options {
            fingerprint: openpgp_key(&point, UNIX_EPOCH + Duration::from_secs(1))?.fingerprint(),
            created: 1,
            cards: PathBuf::new(),
            socket: PathBuf::new(),
            backup_card: None,
        };
        assert_eq!(identity(&options, &point)?.credential, public_key(&point)?);
        options.created = 2;
        assert!(identity(&options, &point).is_err());
        assert!(identity(&options, &[0; POINT_LEN]).is_err());
        Ok(())
    }

    #[tokio::test]
    async fn forwards_card_request_unchanged_and_preserves_refusal() -> Result<()> {
        let dir = tempdir()?;
        let cards = dir.path().join("cards");
        let backend = UnixListener::bind(&cards)?;
        let agent = Agent {
            key_file: Arc::new(dir.path().join("missing.key")),
            options: Arc::new(Options {
                fingerprint: "0000000000000000000000000000000000000000".parse()?,
                created: 0,
                socket: dir.path().join("front"),
                cards,
                backup_card: None,
            }),
            prompt: Arc::default(),
        };
        let request = [protocol::SIGN, 0, 0, 0, 1, 7, 0, 0, 0, 1, 8, 0, 0, 0, 0];
        let expected = [card("test", 1)];
        let listed = answer(&expected)?;
        let service = async move {
            let (mut list, _) = backend.accept().await?;
            assert_eq!(read(&mut list).await?, [protocol::LIST]);
            write(&mut list, &listed).await?;
            let (mut sign, _) = backend.accept().await?;
            assert_eq!(read(&mut sign).await?, request);
            write(&mut sign, &[protocol::FAILURE]).await
        };
        let (front, mut peer) = UnixStream::pair()?;
        let client = async move {
            write(&mut peer, &[protocol::LIST, 1]).await?;
            assert_eq!(read(&mut peer).await?, [protocol::FAILURE]);
            write(&mut peer, &[protocol::LIST]).await?;
            assert_eq!(identities(&read(&mut peer).await?)?, expected);
            write(&mut peer, &request).await?;
            assert_eq!(read(&mut peer).await?, [protocol::FAILURE]);
            Ok(())
        };
        timeout(Duration::from_secs(2), async {
            tokio::try_join!(service, agent.serve(front), client)
        })
        .await??;
        Ok(())
    }

    #[tokio::test]
    async fn only_replaces_stale_private_sockets() -> Result<()> {
        let dir = tempdir()?;
        let path = dir.path().join("agent");
        fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o755))?;
        assert!(bind(&path).await.is_err());
        fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o700))?;
        fs::write(&path, "keep")?;
        assert!(bind(&path).await.is_err());
        assert_eq!(fs::read_to_string(&path)?, "keep");
        fs::remove_file(&path)?;
        let listener = bind(&path).await?;
        assert!(bind(&path).await.is_err());
        drop(listener);
        drop(bind(&path).await?);
        Ok(())
    }
}
