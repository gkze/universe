use std::collections::BTreeMap;
use std::io::ErrorKind;
use std::path::Path;
use std::sync::Arc;
use std::sync::Weak;
use std::time::SystemTime;

use anyhow::Context;
use futures::lock::Mutex;

use openpgp::crypto::mpi;
use openpgp::crypto::Password;
use openpgp::crypto::SessionKey;
use openpgp::packet;
#[cfg(not(target_os = "macos"))]
use openpgp::packet::key::Key4;
use openpgp::packet::key::PublicParts;
use openpgp::packet::key::UnspecifiedRole;
#[cfg(not(target_os = "macos"))]
use openpgp::types::Curve;
use openpgp::types::HashAlgorithm;
use openpgp::types::PublicKeyAlgorithm;
use openpgp::Cert;
use openpgp::Fingerprint;
use openpgp::Result;
use sequoia_openpgp as openpgp;

use sequoia_ipc::Keygrip;

use backend::utils::Directory;
use backend::Error;
use backend::ImportStatus;
use backend::PasswordSource;
use backend::Protection;
use sequoia_keystore_backend as backend;

mod certd;

const BACKEND_ID: &str = "secure-enclave";
const DEVICE_ID: &str = "secure-enclave";
const POINT_LEN: usize = 65;

/// Abstracts the Secure Enclave operations so unit tests can exercise the
/// backend without live Secure Enclave hardware or Touch ID prompts.
trait EnclaveProvider: Send + Sync {
    fn public_point(&self, blob: &[u8]) -> Result<[u8; POINT_LEN]>;
    fn sign(&self, blob: &[u8], hash_algo: HashAlgorithm, digest: &[u8]) -> Result<mpi::Signature>;
}

struct CryptoKitProvider;

impl EnclaveProvider for CryptoKitProvider {
    #[cfg(target_os = "macos")]
    fn public_point(&self, blob: &[u8]) -> Result<[u8; POINT_LEN]> {
        sequoia_secure_enclave::Key::from_blob(blob.to_vec()).public_point()
    }

    #[cfg(not(target_os = "macos"))]
    fn public_point(&self, _blob: &[u8]) -> Result<[u8; POINT_LEN]> {
        Err(
            Error::OperationNotSupported("Apple Secure Enclave is only supported on macOS".into())
                .into(),
        )
    }

    #[cfg(target_os = "macos")]
    fn sign(&self, blob: &[u8], hash_algo: HashAlgorithm, digest: &[u8]) -> Result<mpi::Signature> {
        sequoia_secure_enclave::Key::from_blob(blob.to_vec()).sign(hash_algo, digest)
    }

    #[cfg(not(target_os = "macos"))]
    fn sign(
        &self,
        _blob: &[u8],
        _hash_algo: HashAlgorithm,
        _digest: &[u8],
    ) -> Result<mpi::Signature> {
        Err(
            Error::OperationNotSupported("Apple Secure Enclave is only supported on macOS".into())
                .into(),
        )
    }
}

#[derive(Clone)]
pub struct Backend {
    inner: Arc<Mutex<BackendInternal>>,
}

struct BackendInternal {
    home: Directory,
    certd: Arc<certd::CertD>,
    provider: Arc<dyn EnclaveProvider>,
    device: Option<Device>,
}

/// A Device exposes the usable keys managed by this Mac's Secure Enclave.
#[derive(Clone)]
pub struct Device {
    id: String,
    inner: Arc<Mutex<DeviceInternal>>,
}

impl Device {
    fn downgrade(&self) -> WeakDevice {
        WeakDevice {
            id: self.id.clone(),
            inner: Arc::downgrade(&self.inner),
        }
    }
}

#[derive(Clone)]
struct WeakDevice {
    id: String,
    inner: Weak<Mutex<DeviceInternal>>,
}

impl WeakDevice {
    fn upgrade(&self) -> Option<Device> {
        Some(Device {
            id: self.id.clone(),
            inner: self.inner.upgrade()?,
        })
    }
}

struct DeviceInternal {
    keys: BTreeMap<Fingerprint, Key>,
}

#[derive(Clone)]
pub struct Key {
    fingerprint: Fingerprint,
    inner: Arc<Mutex<KeyInternal>>,
}

struct KeyInternal {
    device: WeakDevice,
    fingerprint: Fingerprint,
    public_key: packet::Key<PublicParts, UnspecifiedRole>,
    blob: Vec<u8>,
    provider: Arc<dyn EnclaveProvider>,
}

impl Backend {
    /// Initializes the Secure Enclave backend.
    ///
    /// `home` is the directory where the backend looks for `.key` blobs, e.g.,
    /// `<keystore>/secure-enclave`.
    pub async fn init<P: AsRef<Path>>(home: P, _default: bool) -> Result<Self> {
        log::trace!("Backend::init");

        let certd = Arc::new(certd::CertD::new()?);
        Self::init_with(home, certd, Arc::new(CryptoKitProvider)).await
    }

    /// Initializes an ephemeral Secure Enclave backend.
    ///
    /// Primarily useful for testing.
    pub async fn init_ephemeral() -> Result<Self> {
        log::trace!("Backend::init_ephemeral");

        let home = Directory::ephemeral()?;
        Self::init(home, false).await
    }

    async fn init_with<P: AsRef<Path>>(
        home: P,
        certd: Arc<certd::CertD>,
        provider: Arc<dyn EnclaveProvider>,
    ) -> Result<Self> {
        let home = Directory::from(home.as_ref());

        let mut inner = BackendInternal {
            home,
            certd,
            provider,
            device: None,
        };

        // Keep the backend available for retries after a failed initial scan.
        if let Err(err) = inner.scan_internal().await {
            log::debug!("Scanning Secure Enclave keys: {err:#}");
        }

        Ok(Backend {
            inner: Arc::new(Mutex::new(inner)),
        })
    }
}

#[cfg(target_os = "macos")]
fn null_openpgp_key(point: &[u8; POINT_LEN]) -> Result<packet::Key<PublicParts, UnspecifiedRole>> {
    sequoia_secure_enclave::openpgp_key(point, SystemTime::UNIX_EPOCH)
}

#[cfg(not(target_os = "macos"))]
fn null_openpgp_key(point: &[u8; POINT_LEN]) -> Result<packet::Key<PublicParts, UnspecifiedRole>> {
    const P256_P: [u8; 32] = [
        0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
        0xff, 0xff,
    ];
    let x = &point[1..=32];
    let y = &point[33..];
    if point[0] != 0x04
        || !point[1..].iter().any(|&b| b != 0)
        || x >= &P256_P[..]
        || y >= &P256_P[..]
    {
        return Err(anyhow::anyhow!(
            "invalid uncompressed P-256 point (prefix 0x{:02x})",
            point[0]
        ));
    }
    Ok(Key4::new(
        SystemTime::UNIX_EPOCH,
        PublicKeyAlgorithm::ECDSA,
        mpi::PublicKey::ECDSA {
            curve: Curve::NistP256,
            q: mpi::MPI::new(point),
        },
    )?
    .into())
}

impl BackendInternal {
    async fn scan_internal(&mut self) -> Result<()> {
        log::trace!("Backend::scan");

        let entries = match self.home.read_dir() {
            Ok(entries) => entries,
            Err(err) if err.kind() == ErrorKind::NotFound => {
                self.device = None;
                return Ok(());
            }
            Err(err) => {
                return Err(err).with_context(|| format!("{:?}", self.home.display()));
            }
        };

        let mut discovered: BTreeMap<
            Fingerprint,
            (packet::Key<PublicParts, UnspecifiedRole>, Vec<u8>),
        > = BTreeMap::new();

        for entry in entries {
            let entry = entry.with_context(|| format!("Listing {}", self.home.display()))?;
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("key") {
                log::debug!("Ignoring {:?}", path);
                continue;
            }
            if !path
                .metadata()
                .with_context(|| format!("Inspecting {}", path.display()))?
                .is_file()
            {
                log::debug!("Ignoring non-file {:?}", path);
                continue;
            }

            let blob =
                std::fs::read(&path).with_context(|| format!("Reading {}", path.display()))?;

            let point = match self.provider.public_point(&blob) {
                Ok(point) => point,
                Err(err) => {
                    log::debug!(
                        "Failed to load Secure Enclave key {}: {}",
                        path.display(),
                        err
                    );
                    continue;
                }
            };

            let null_key = match null_openpgp_key(&point) {
                Ok(key) => key,
                Err(err) => {
                    log::debug!(
                        "{}: Failed to derive null OpenPGP key: {}",
                        path.display(),
                        err
                    );
                    continue;
                }
            };

            let keygrip = match Keygrip::of(null_key.mpis()) {
                Ok(keygrip) => keygrip,
                Err(err) => {
                    log::debug!("{}: Failed to compute keygrip: {}", path.display(), err);
                    continue;
                }
            };

            let Some(public_key) = self.certd.find(&keygrip).await.context("Reading cert-d")?
            else {
                continue;
            };

            let fingerprint = public_key.fingerprint();
            log::debug!("Found Secure Enclave key {}", fingerprint);
            discovered.insert(fingerprint, (public_key, blob));
        }

        if discovered.is_empty() {
            self.device = None;
            return Ok(());
        }

        let device = self.device.get_or_insert_with(|| Device {
            id: DEVICE_ID.to_string(),
            inner: Arc::new(Mutex::new(DeviceInternal {
                keys: BTreeMap::new(),
            })),
        });
        let weak_device = device.downgrade();

        let mut device_internal = device.inner.lock().await;
        device_internal
            .keys
            .retain(|fingerprint, _| discovered.contains_key(fingerprint));

        for (fingerprint, (public_key, blob)) in discovered {
            if let std::collections::btree_map::Entry::Vacant(entry) =
                device_internal.keys.entry(fingerprint.clone())
            {
                let key = Key {
                    fingerprint: fingerprint.clone(),
                    inner: Arc::new(Mutex::new(KeyInternal {
                        device: weak_device.clone(),
                        fingerprint,
                        public_key,
                        blob,
                        provider: Arc::clone(&self.provider),
                    })),
                };
                entry.insert(key);
            }
        }

        Ok(())
    }
}

#[async_trait::async_trait]
impl backend::Backend for Backend {
    fn id(&self) -> String {
        BACKEND_ID.into()
    }

    async fn scan(&mut self) -> Result<()> {
        let mut backend = self.inner.lock().await;
        backend.scan_internal().await
    }

    async fn list<'a>(
        &'a self,
    ) -> Box<
        dyn Iterator<Item = Box<dyn backend::DeviceHandle + Send + Sync + 'a>> + Send + Sync + 'a,
    > {
        log::trace!("Backend::list");

        let mut backend = self.inner.lock().await;
        if let Err(err) = backend.scan_internal().await {
            log::debug!("Scanning Secure Enclave keys: {err:#}");
        }

        let devices: Vec<Box<dyn backend::DeviceHandle + Send + Sync>> = backend
            .device
            .iter()
            .map(|device| Box::new(device.clone()) as Box<dyn backend::DeviceHandle + Send + Sync>)
            .collect();

        Box::new(devices.into_iter())
    }

    async fn find_device<'a>(
        &self,
        id: &str,
    ) -> Result<Box<dyn backend::DeviceHandle + Send + Sync + 'a>> {
        log::trace!("Backend::find_device");

        let mut backend = self.inner.lock().await;

        for scan in [false, true] {
            if scan {
                log::trace!("Rescanning");
                backend.scan_internal().await?;
            }

            if let Some(device) = backend.device.as_ref() {
                if device.id == id {
                    return Ok(
                        Box::new(device.clone()) as Box<dyn backend::DeviceHandle + Send + Sync>
                    );
                }
            }
        }

        Err(Error::NotFound(id.into()).into())
    }

    async fn find_key<'a>(
        &self,
        id: &str,
    ) -> Result<Box<dyn backend::KeyHandle + Send + Sync + 'a>> {
        log::trace!("Backend::find_key");

        let mut backend = self.inner.lock().await;

        for scan in [false, true] {
            if scan {
                log::trace!("Rescanning");
                backend.scan_internal().await?;
            }

            if let Some(device) = backend.device.as_ref() {
                let device = device.inner.lock().await;
                for (key_id, key) in device.keys.iter() {
                    if key_id.to_string() == id {
                        return Ok(
                            Box::new(key.clone()) as Box<dyn backend::KeyHandle + Send + Sync>
                        );
                    }
                }
            }
        }

        Err(Error::NotFound(id.into()).into())
    }

    async fn import<'a>(
        &self,
        _cert: Cert,
    ) -> Result<Vec<(ImportStatus, Box<dyn backend::KeyHandle + Send + Sync + 'a>)>> {
        log::trace!("Backend::import");

        Err(Error::ExternalImportRequired(Some(
            "Use sq-secure-enclave generate to create Secure Enclave keys.".into(),
        ))
        .into())
    }
}

#[async_trait::async_trait]
impl backend::DeviceHandle for Device {
    fn id(&self) -> String {
        log::trace!("Device::id");

        self.id.clone()
    }

    async fn available(&self) -> bool {
        log::trace!("Device::available");
        true
    }

    async fn configured(&self) -> bool {
        log::trace!("Device::configured");
        true
    }

    async fn registered(&self) -> bool {
        log::trace!("Device::registered");
        true
    }

    async fn lock(&mut self) -> Result<()> {
        log::trace!("Device::lock");
        Ok(())
    }

    async fn list<'a>(
        &'a self,
    ) -> Box<dyn Iterator<Item = Box<dyn backend::KeyHandle + Send + Sync + 'a>> + Send + Sync + 'a>
    {
        log::trace!("Device::list");

        let device = self.inner.lock().await;
        let keys = device
            .keys
            .values()
            .map(|key| Box::new(key.clone()) as Box<dyn backend::KeyHandle + Send + Sync>)
            .collect::<Vec<_>>();

        Box::new(keys.into_iter())
    }
}

#[async_trait::async_trait]
impl backend::KeyHandle for Key {
    fn id(&self) -> String {
        log::trace!("Key::id");
        self.fingerprint.to_string()
    }

    fn fingerprint(&self) -> Fingerprint {
        log::trace!("Key::fingerprint");
        self.fingerprint.clone()
    }

    async fn device<'a>(&self) -> Box<dyn backend::DeviceHandle + Send + Sync + 'a> {
        log::trace!("Key::device");

        let key_internal = self.inner.lock().await;
        let device = key_internal
            .device
            .upgrade()
            .expect("Secure Enclave device disappeared");

        Box::new(device)
    }

    async fn available(&self) -> bool {
        log::trace!("Key::available");
        true
    }

    async fn locked(&self) -> Protection {
        log::trace!("Key::locked");
        Protection::Unlocked
    }

    async fn password_source(&self) -> PasswordSource {
        log::trace!("Key::password_source");
        PasswordSource::ExternalSideEffect
    }

    async fn decryption_capable(&self) -> bool {
        log::trace!("Key::decryption_capable");
        false
    }

    async fn signing_capable(&self) -> bool {
        log::trace!("Key::signing_capable");
        true
    }

    async fn unlock(&mut self, password: Option<&Password>) -> Result<()> {
        log::trace!("Key::unlock");

        let key_internal = self.inner.lock().await;
        if password.is_none() {
            return Err(Error::NoExternalPassword(None).into());
        }

        Err(Error::AlreadyUnlocked(key_internal.fingerprint.to_string()).into())
    }

    async fn lock(&mut self) -> Result<()> {
        log::trace!("Key::lock");
        Ok(())
    }

    async fn public_key(&self) -> packet::Key<PublicParts, UnspecifiedRole> {
        log::trace!("Key::public_key");

        let key = self.inner.lock().await;
        key.public_key.clone()
    }

    async fn decrypt_ciphertext(
        &mut self,
        _ciphertext: &mpi::Ciphertext,
        _plaintext_len: Option<usize>,
    ) -> Result<SessionKey> {
        log::trace!("Key::decrypt_ciphertext");

        Err(
            Error::OperationNotSupported("Secure Enclave keys do not support decryption.".into())
                .into(),
        )
    }

    async fn sign(
        &mut self,
        hash_algo: HashAlgorithm,
        digest: &[u8],
    ) -> Result<(PublicKeyAlgorithm, mpi::Signature)> {
        log::trace!("Key::sign({})", hash_algo);

        let (pk_algo, blob, provider) = {
            let key_internal = self.inner.lock().await;
            (
                key_internal.public_key.pk_algo(),
                key_internal.blob.clone(),
                Arc::clone(&key_internal.provider),
            )
        };

        let digest = digest.to_vec();
        let sig = tokio::task::spawn_blocking(move || provider.sign(&blob, hash_algo, &digest))
            .await
            .context("Secure Enclave signing task failed")??;

        Ok((pk_algo, sig))
    }

    async fn export(&mut self) -> Result<packet::Key<packet::key::SecretParts, UnspecifiedRole>> {
        Err(
            Error::OperationNotSupported("Secure Enclave private keys cannot be exported.".into())
                .into(),
        )
    }

    async fn change_password(&mut self, _password: Option<&Password>) -> Result<()> {
        log::trace!("Key::change_password");

        Err(Error::OperationNotSupported(
            "Secure Enclave keys are protected by Touch ID, not a password.".into(),
        )
        .into())
    }

    async fn delete_secret_key_material(&mut self) -> Result<()> {
        log::trace!("Key::delete_secret_key_material");

        Err(Error::OperationNotSupported(
            "Remove the .key blob from the secure-enclave directory to delete a key.".into(),
        )
        .into())
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};

    use backend::Backend as _;
    use openpgp::serialize::SerializeInto;

    use super::*;

    static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(label: &str) -> Result<Self> {
            let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!(
                "sequoia-keystore-se-test-{label}-{}-{seq}",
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

    /// Synthetic provider for deterministic unit tests: a valid test blob is
    /// `b"MOCKSE" || <65-byte uncompressed P-256 point>`.
    struct MockProvider;

    const MOCK_MAGIC: &[u8] = b"MOCKSE";

    impl MockProvider {
        fn encode_blob(point: &[u8; POINT_LEN]) -> Vec<u8> {
            let mut blob = Vec::with_capacity(MOCK_MAGIC.len() + POINT_LEN);
            blob.extend_from_slice(MOCK_MAGIC);
            blob.extend_from_slice(point);
            blob
        }
    }

    impl EnclaveProvider for MockProvider {
        fn public_point(&self, blob: &[u8]) -> Result<[u8; POINT_LEN]> {
            let rest = blob
                .strip_prefix(MOCK_MAGIC)
                .ok_or_else(|| anyhow::anyhow!("corrupt mock Secure Enclave blob"))?;
            rest.try_into()
                .map_err(|_| anyhow::anyhow!("invalid mock point length"))
        }

        fn sign(
            &self,
            blob: &[u8],
            hash_algo: HashAlgorithm,
            digest: &[u8],
        ) -> Result<mpi::Signature> {
            let _ = self.public_point(blob)?;
            if digest.len() < 32 {
                return Err(anyhow::anyhow!("digest too short for {hash_algo}"));
            }
            let mut r = [0u8; 32];
            r[31] = 0x11;
            let mut s = [0u8; 32];
            s[31] = 0x22;
            Ok(mpi::Signature::ECDSA {
                r: mpi::MPI::new(&r),
                s: mpi::MPI::new(&s),
            })
        }
    }

    pub(super) fn make_p256_cert_and_point() -> Result<(Cert, [u8; POINT_LEN])> {
        // A bare public certificate suffices for discovery. Use the public
        // P-256 generator and a creation time distinct from the lookup key.
        let point = openpgp::fmt::hex::decode(concat!(
            "04",
            "6B17D1F2E12C4247F8BCE6E563A440F277037D812DEB33A0F4A13945D898C296",
            "4FE342E2FE1A7F9B8EE7EB4A7C0F9E162BCE33576B315ECECBB6406837BF51F5",
        ))?
        .try_into()
        .map_err(|_| anyhow::anyhow!("invalid fixture length"))?;
        let mut key = null_openpgp_key(&point)?.role_into_primary();
        key.set_creation_time(
            SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000),
        )?;
        let cert = Cert::from_packets(std::iter::once(openpgp::Packet::from(key)))?;
        Ok((cert, point))
    }

    fn insert_cert(certd_dir: &Path, cert: &Cert) -> Result<()> {
        let store = openpgp_cert_d::CertD::with_base_dir(certd_dir)?;
        let bytes = cert.to_vec()?;
        let _ = store.insert_data(&bytes, false, |new, _| {
            Ok(openpgp_cert_d::MergeResult::DataRef(new))
        })?;
        Ok(())
    }

    #[tokio::test]
    async fn empty_and_missing_home_yield_no_devices_or_keys() -> Result<()> {
        let tmp = TempDir::new("missing")?;
        let missing_home = tmp.path().join("does-not-exist");
        let certd_dir = tmp.path().join("certd");
        fs::create_dir_all(&certd_dir)?;

        let certd = Arc::new(certd::CertD::open(&certd_dir)?);
        let backend = Backend::init_with(&missing_home, certd, Arc::new(MockProvider)).await?;

        assert_eq!(backend.id(), "secure-enclave");
        assert_eq!(backend.list().await.count(), 0);
        assert!(backend.find_device("secure-enclave").await.is_err());
        assert!(backend
            .find_key("0000000000000000000000000000000000000000")
            .await
            .is_err());

        // Now create an empty home directory and rescan.
        fs::create_dir_all(&missing_home)?;
        let mut backend = backend;
        backend.scan().await?;
        assert_eq!(backend.list().await.count(), 0);
        Ok(())
    }

    #[tokio::test]
    async fn ignores_non_key_files_and_corrupt_blobs() -> Result<()> {
        let tmp = TempDir::new("corrupt")?;
        let home = tmp.path().join("secure-enclave");
        let certd_dir = tmp.path().join("certd");
        fs::create_dir_all(&home)?;
        fs::create_dir_all(&certd_dir)?;

        fs::write(home.join("notes.txt"), b"not a key")?;
        fs::write(home.join("partial.key.tmp"), b"temp file")?;
        fs::write(home.join("corrupt.key"), b"not-valid-blob")?;
        fs::create_dir_all(home.join("subdir.key"))?;

        let certd = Arc::new(certd::CertD::open(&certd_dir)?);
        let backend = Backend::init_with(&home, certd, Arc::new(MockProvider)).await?;
        assert_eq!(backend.list().await.count(), 0);
        Ok(())
    }

    #[tokio::test]
    async fn skips_valid_key_missing_from_certd_then_finds_after_import() -> Result<()> {
        let tmp = TempDir::new("certd-lookup")?;
        let home = tmp.path().join("secure-enclave");
        let certd_dir = tmp.path().join("certd");
        fs::create_dir_all(&home)?;
        fs::create_dir_all(&certd_dir)?;

        let (cert, point) = make_p256_cert_and_point()?;
        let fingerprint = cert.fingerprint();
        fs::write(
            home.join(format!("{fingerprint}.key")),
            MockProvider::encode_blob(&point),
        )?;

        let certd = Arc::new(certd::CertD::open(&certd_dir)?);
        let backend = Backend::init_with(&home, certd, Arc::new(MockProvider)).await?;

        // Not in cert-d yet, so skipped.
        assert_eq!(backend.list().await.count(), 0);
        assert!(backend.find_key(&fingerprint.to_string()).await.is_err());

        // Import cert into cert-d; find_key rescans and discovers it.
        insert_cert(&certd_dir, &cert)?;
        let handle = backend.find_key(&fingerprint.to_string()).await?;
        assert_eq!(handle.fingerprint(), fingerprint);
        assert_eq!(handle.id(), fingerprint.to_string());
        Ok(())
    }

    #[tokio::test]
    async fn discovers_key_reports_capabilities_signs_and_rejects_unsupported_ops() -> Result<()> {
        let tmp = TempDir::new("full-lifecycle")?;
        let home = tmp.path().join("secure-enclave");
        let certd_dir = tmp.path().join("certd");
        fs::create_dir_all(&home)?;
        fs::create_dir_all(&certd_dir)?;

        let (cert, point) = make_p256_cert_and_point()?;
        let fingerprint = cert.fingerprint();
        insert_cert(&certd_dir, &cert)?;
        fs::write(
            home.join(format!("{fingerprint}.key")),
            MockProvider::encode_blob(&point),
        )?;

        let certd = Arc::new(certd::CertD::open(&certd_dir)?);
        let backend = Backend::init_with(&home, certd, Arc::new(MockProvider)).await?;

        // Backend & device enumeration.
        let devices: Vec<_> = backend.list().await.collect();
        assert_eq!(devices.len(), 1);
        assert_eq!(devices[0].id(), "secure-enclave");
        assert!(devices[0].available().await);
        assert!(devices[0].configured().await);
        assert!(devices[0].registered().await);

        let mut device = backend.find_device("secure-enclave").await?;
        device.lock().await?;
        let keys: Vec<_> = device.list().await.collect();
        assert_eq!(keys.len(), 1);
        assert_eq!(keys[0].fingerprint(), fingerprint);

        // KeyHandle metadata & operations.
        let mut key = backend.find_key(&fingerprint.to_string()).await?;
        assert!(key.available().await);
        assert!(matches!(key.locked().await, Protection::Unlocked));
        assert!(matches!(
            key.password_source().await,
            PasswordSource::ExternalSideEffect
        ));
        assert!(key.signing_capable().await);
        assert!(!key.decryption_capable().await);
        assert_eq!(key.public_key().await.fingerprint(), fingerprint);
        assert_eq!(key.device().await.id(), "secure-enclave");

        // Signing succeeds with ECDSA signature.
        let (algo, sig) = key.sign(HashAlgorithm::SHA256, &[0x42; 32]).await?;
        assert_eq!(algo, PublicKeyAlgorithm::ECDSA);
        assert!(matches!(sig, mpi::Signature::ECDSA { .. }));

        // Short digest fails cleanly.
        assert!(key.sign(HashAlgorithm::SHA1, &[0x42; 20]).await.is_err());

        // Unsupported operations return structured errors.
        let dummy_ct = mpi::Ciphertext::ECDH {
            e: mpi::MPI::new(&[1]),
            key: Box::new([0]),
        };
        assert!(key.decrypt_ciphertext(&dummy_ct, None).await.is_err());
        assert!(key.export().await.is_err());
        assert!(key.change_password(None).await.is_err());
        assert!(key.delete_secret_key_material().await.is_err());
        assert!(key.unlock(None).await.is_err());
        assert!(key.unlock(Some(&Password::from("pw"))).await.is_err());
        key.lock().await?;

        // Backend::import returns ExternalImportRequired.
        assert!(backend.import(cert).await.is_err());
        Ok(())
    }

    #[tokio::test]
    async fn rescan_removes_deleted_key_files() -> Result<()> {
        let tmp = TempDir::new("rescan-delete")?;
        let home = tmp.path().join("secure-enclave");
        let certd_dir = tmp.path().join("certd");
        fs::create_dir_all(&home)?;
        fs::create_dir_all(&certd_dir)?;

        let (cert, point) = make_p256_cert_and_point()?;
        let fingerprint = cert.fingerprint();
        insert_cert(&certd_dir, &cert)?;
        let key_path = home.join(format!("{fingerprint}.key"));
        fs::write(&key_path, MockProvider::encode_blob(&point))?;

        let certd = Arc::new(certd::CertD::open(&certd_dir)?);
        let mut backend = Backend::init_with(&home, certd, Arc::new(MockProvider)).await?;
        assert!(backend.find_key(&fingerprint.to_string()).await.is_ok());

        fs::remove_file(&key_path)?;
        #[cfg(unix)]
        {
            // A symlink loop makes metadata fail even for a privileged test runner.
            std::os::unix::fs::symlink(&key_path, &key_path)?;
            assert!(backend.scan().await.is_err());
            assert_eq!(backend.list().await.count(), 1);
            let Some(error) = backend.find_key("missing").await.err() else {
                anyhow::bail!("unexpected key");
            };
            assert!(error.downcast_ref::<std::io::Error>().is_some());
            fs::remove_file(&key_path)?;
        }
        backend.scan().await?;
        assert_eq!(backend.list().await.count(), 0);
        assert!(backend.find_key(&fingerprint.to_string()).await.is_err());
        Ok(())
    }

    #[tokio::test]
    async fn real_cryptokit_provider_skips_corrupt_blob_without_hardware() -> Result<()> {
        let tmp = TempDir::new("real-provider-corrupt")?;
        let home = tmp.path().join("secure-enclave");
        let certd_dir = tmp.path().join("certd");
        fs::create_dir_all(&home)?;
        fs::create_dir_all(&certd_dir)?;

        fs::write(home.join("corrupt.key"), b"not-a-cryptokit-blob")?;

        let certd = Arc::new(certd::CertD::open(&certd_dir)?);
        let backend = Backend::init_with(&home, certd, Arc::new(CryptoKitProvider)).await?;
        assert_eq!(backend.list().await.count(), 0);
        Ok(())
    }
}
