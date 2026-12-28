use std::collections::HashMap;
use std::path::Path;

use futures::lock::Mutex;

use openpgp::cert::raw::RawCert;
use openpgp::packet::key::PublicParts;
use openpgp::packet::key::UnspecifiedRole;
use openpgp::packet::Key;
use openpgp::parse::Parse;
use sequoia_openpgp as openpgp;

use openpgp_cert_d as cert_d;

use crate::Keygrip;
use crate::Result;

#[derive(Default)]
struct CertDCache {
    certd_tag: Option<cert_d::Tag>,
    // A cache of keygrips to public keys.
    keys: HashMap<Keygrip, Key<PublicParts, UnspecifiedRole>>,
}

pub struct CertD {
    certd: cert_d::CertD,
    cache: Mutex<CertDCache>,
}

impl CertD {
    /// Opens the default cert-d.
    pub fn new() -> Result<Self> {
        Ok(CertD {
            certd: cert_d::CertD::new()?,
            cache: Mutex::new(CertDCache::default()),
        })
    }

    /// Opens the specified cert-d.
    #[allow(dead_code)]
    pub fn open<P>(path: P) -> Result<Self>
    where
        P: AsRef<Path>,
    {
        Ok(CertD {
            certd: cert_d::CertD::with_base_dir(path.as_ref())?,
            cache: Mutex::new(CertDCache::default()),
        })
    }
}

impl CertDCache {
    // Build a replacement off to the side. An incomplete read must never
    // publish a tag or turn an unavailable certificate into a cached miss.
    fn refresh(
        &mut self,
        tag: cert_d::Tag,
        files: impl Iterator<Item = cert_d::Result<(String, cert_d::Tag, Vec<u8>)>>,
    ) -> Result<()> {
        if self.certd_tag == Some(tag) {
            return Ok(());
        }

        let mut keys = HashMap::with_capacity(128);
        for item in files {
            let (fingerprint, _, bytes) = item?;
            let cert = match RawCert::from_bytes(&bytes) {
                Ok(cert) => cert,
                Err(err) => {
                    log::debug!("Parsing certificate for {}: {}", fingerprint, err);
                    continue;
                }
            };

            for key in cert.keys() {
                let Ok(keygrip) = Keygrip::of(key.mpis()) else {
                    continue;
                };

                keys.insert(keygrip, key);
            }
        }

        self.keys = keys;
        self.certd_tag = Some(tag);
        Ok(())
    }
}

impl CertD {
    /// Look up a public key by its keygrip after a complete store scan.
    pub async fn find(
        &self,
        keygrip: &Keygrip,
    ) -> Result<Option<Key<PublicParts, UnspecifiedRole>>> {
        let mut cache = self.cache.lock().await;
        cache.refresh(self.certd.tag(), self.certd.iter())?;
        if let Some(key) = cache.keys.get(keygrip) {
            log::trace!("{} maps to {}", keygrip, key.fingerprint());
            Ok(Some(key.clone()))
        } else {
            log::debug!(
                "{} unusable: can't find the public key (try importing it)",
                keygrip
            );
            Ok(None)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use openpgp::serialize::SerializeInto;

    #[test]
    fn retries_failed_scan_with_same_tag() -> Result<()> {
        let mut cache = CertDCache::default();
        let (cert, _) = crate::tests::make_p256_cert_and_point()?;
        let previous = cert_d::Tag(1);
        let entry = (cert.fingerprint().to_string(), previous, cert.to_vec()?);
        cache.refresh(previous, std::iter::once(Ok(entry)))?;
        assert_eq!(cache.keys.len(), 1);
        let tag = cert_d::Tag(2);
        let failure = cert_d::Error::IoError(std::io::Error::other("read interrupted"));
        assert!(cache.refresh(tag, std::iter::once(Err(failure))).is_err());
        assert_eq!(cache.certd_tag, Some(previous));
        assert_eq!(cache.keys.len(), 1);
        cache.refresh(tag, std::iter::empty())?;
        assert_eq!(cache.certd_tag, Some(tag));
        assert!(cache.keys.is_empty());
        Ok(())
    }
}
