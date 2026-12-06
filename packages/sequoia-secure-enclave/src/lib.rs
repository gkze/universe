//! Keys in the Apple Secure Enclave, for Sequoia.
//!
//! The Secure Enclave holds NIST P-256 keys that never leave it, and can
//! require Touch ID for each use. This crate creates such keys, presents them
//! as OpenPGP ECDSA keys, and signs with them.
//!
//! A key is kept as `CryptoKit`'s data representation of it: an opaque blob
//! that only the Secure Enclave of the Mac that created it can use. It is not
//! secret, but losing it loses the key. Keeping a key this way needs no
//! keychain entitlement, so unsigned programs can use it.
//!
//! `CryptoKit`, the only interface to the Secure Enclave that doesn't need an
//! entitlement, is a Swift framework: `Enclave.swift` exports the three
//! operations used here as C functions.

use std::fmt;
use std::time::SystemTime;

use anyhow::anyhow;
use openpgp::Result;
use openpgp::crypto::mpi;
use openpgp::packet;
use openpgp::packet::key::{Key4, KeyParts, KeyRole, PublicParts, UnspecifiedRole};
use openpgp::types::{Curve, HashAlgorithm, PublicKeyAlgorithm};
use sequoia_openpgp as openpgp;

mod ffi;

// Linked only for its vendored feature (Cargo.toml): Sequoia's OpenSSL
// backend then uses the statically built copy.
#[cfg(any(test, feature = "crypto-openssl"))]
use openssl as _;

pub use ffi::{POINT_LEN, SCALAR_LEN, SIGNATURE_LEN};

/// A P-256 signing key in this Mac's Secure Enclave.
#[derive(Clone)]
pub struct Key {
    blob: Vec<u8>,
}

impl fmt::Debug for Key {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Key").finish_non_exhaustive()
    }
}

impl Key {
    /// Creates a key in the Secure Enclave.
    ///
    /// The key can be used only after Touch ID with any enrolled finger, and
    /// only while the Mac is unlocked. There is no password fallback.
    ///
    /// # Errors
    ///
    /// When the Mac has no Secure Enclave or no Touch ID.
    pub fn generate() -> Result<Self> {
        Ok(Self {
            blob: ffi::generate()?,
        })
    }

    /// Returns the key that `blob`, as returned by [`Key::blob`], represents.
    #[must_use]
    pub const fn from_blob(blob: Vec<u8>) -> Self {
        Self { blob }
    }

    /// Returns `CryptoKit`'s data representation of the key: what to store.
    #[must_use]
    pub fn blob(&self) -> &[u8] {
        &self.blob
    }

    /// Returns the key's public point, uncompressed.
    ///
    /// # Errors
    ///
    /// When the blob isn't a key of this Mac's Secure Enclave.
    pub fn public_point(&self) -> Result<[u8; POINT_LEN]> {
        ffi::public_point(&self.blob)
    }

    /// Returns the key as an OpenPGP ECDSA key created at `creation_time`.
    ///
    /// An OpenPGP key's fingerprint covers its creation time, which the
    /// Secure Enclave doesn't store: pass the same time to get the same key.
    ///
    /// # Errors
    ///
    /// When the blob isn't a key of this Mac's Secure Enclave.
    pub fn openpgp_key(
        &self,
        creation_time: SystemTime,
    ) -> Result<packet::Key<PublicParts, UnspecifiedRole>> {
        openpgp_key(&self.public_point()?, creation_time)
    }

    /// Signs `digest`, the hash of the data to sign, after Touch ID.
    ///
    /// ECDSA on P-256 signs a 256-bit digest; a longer one is cut to its
    /// leftmost 256 bits, as ECDSA specifies (FIPS 186-5, section 6.4.1), so
    /// SHA-384 and SHA-512 work too.
    ///
    /// # Errors
    ///
    /// When `digest` is shorter than 256 bits, or Touch ID is cancelled or
    /// fails.
    pub fn sign(&self, hash_algo: HashAlgorithm, digest: &[u8]) -> Result<mpi::Signature> {
        let leftmost = leftmost_bits(hash_algo, digest)?;
        Ok(ecdsa_signature(&ffi::sign_digest(&self.blob, &leftmost)?))
    }
}

/// An uncompressed P-256 point as an OpenPGP ECDSA key.
///
/// # Errors
///
/// When Sequoia rejects the key.
pub fn openpgp_key(
    point: &[u8; POINT_LEN],
    creation_time: SystemTime,
) -> Result<packet::Key<PublicParts, UnspecifiedRole>> {
    Ok(Key4::new(
        creation_time,
        PublicKeyAlgorithm::ECDSA,
        mpi::PublicKey::ECDSA {
            curve: Curve::NistP256,
            q: mpi::MPI::new(point),
        },
    )?
    .into())
}

/// Returns the uncompressed point of a NIST P-256 ECDSA key.
#[must_use]
pub fn point_of<P: KeyParts, R: KeyRole>(key: &packet::Key<P, R>) -> Option<&[u8]> {
    match key.mpis() {
        mpi::PublicKey::ECDSA {
            curve: Curve::NistP256,
            q,
        } => Some(q.value()),
        _ => None,
    }
}

/// The leftmost 256 bits of `digest`, which ECDSA on P-256 signs.
fn leftmost_bits(hash_algo: HashAlgorithm, digest: &[u8]) -> Result<[u8; SCALAR_LEN]> {
    digest
        .get(..SCALAR_LEN)
        .and_then(|leftmost| <[u8; SCALAR_LEN]>::try_from(leftmost).ok())
        .ok_or_else(|| {
            anyhow!(
                "a {}-byte {hash_algo} digest is too short for P-256, which needs at least {SCALAR_LEN} bytes",
                digest.len()
            )
        })
}

/// An OpenPGP ECDSA signature from a raw one (r || s).
fn ecdsa_signature(raw: &[u8; SIGNATURE_LEN]) -> mpi::Signature {
    let (r, s) = raw.split_at(SCALAR_LEN);
    mpi::Signature::ECDSA {
        r: mpi::MPI::new(r),
        s: mpi::MPI::new(s),
    }
}

/// A [`Signer`](openpgp::crypto::Signer) for a Secure Enclave key.
#[derive(Debug)]
pub struct Signer {
    key: Key,
    public: packet::Key<PublicParts, UnspecifiedRole>,
}

impl Signer {
    /// Checks that `public` carries the same P-256 point as `actual_point`.
    fn verify_public(
        public: &packet::Key<PublicParts, UnspecifiedRole>,
        actual_point: &[u8; POINT_LEN],
    ) -> Result<()> {
        if point_of(public) != Some(&actual_point[..]) {
            return Err(anyhow!(
                "{} is not this Secure Enclave key",
                public.fingerprint()
            ));
        }
        Ok(())
    }

    /// Pairs `key` with its OpenPGP form, `public`.
    ///
    /// # Errors
    ///
    /// When `public` isn't `key`, or the blob isn't a key of this Mac's
    /// Secure Enclave.
    pub fn new(key: Key, public: packet::Key<PublicParts, UnspecifiedRole>) -> Result<Self> {
        Self::verify_public(&public, &key.public_point()?)?;
        Ok(Self { key, public })
    }
}

impl openpgp::crypto::Signer for Signer {
    fn public(&self) -> &packet::Key<PublicParts, UnspecifiedRole> {
        &self.public
    }

    fn sign(&mut self, hash_algo: HashAlgorithm, digest: &[u8]) -> Result<mpi::Signature> {
        self.key.sign(hash_algo, digest)
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;

    #[test]
    fn longer_digests_are_cut_to_their_leftmost_256_bits() -> Result<()> {
        let sha512: Vec<u8> = (0..64).collect();
        let leftmost = leftmost_bits(HashAlgorithm::SHA512, &sha512)?;
        assert_eq!(leftmost[..], sha512[..SCALAR_LEN]);
        Ok(())
    }

    #[test]
    fn shorter_digests_are_refused() {
        assert!(leftmost_bits(HashAlgorithm::SHA1, &[0; 20]).is_err());
    }

    #[test]
    fn a_raw_signature_splits_into_r_and_s() {
        let mut raw = [0; SIGNATURE_LEN];
        raw[31] = 1;
        raw[32] = 0xff;
        let signature = ecdsa_signature(&raw);
        let mpi::Signature::ECDSA { r, s } = &signature else {
            unreachable!("ecdsa_signature makes ECDSA signatures")
        };
        // MPIs drop leading zeros.
        assert_eq!(r.value(), [1]);
        assert_eq!(s.value().len(), SCALAR_LEN);
    }

    #[test]
    fn the_openpgp_key_depends_on_the_creation_time() -> Result<()> {
        let mut point = [0; POINT_LEN];
        point[0] = 4;
        point[1] = 1;
        let t = SystemTime::UNIX_EPOCH + Duration::from_hours(470_000);
        let a = openpgp_key(&point, t)?;
        let b = openpgp_key(&point, t)?;
        let c = openpgp_key(&point, t + Duration::from_secs(1))?;
        assert_eq!(a.fingerprint(), b.fingerprint());
        assert_ne!(a.fingerprint(), c.fingerprint());
        assert_eq!(point_of(&a), Some(&point[..]));
        Ok(())
    }

    #[test]
    fn ffi_rejects_invalid_blob_for_public_point_and_sign() {
        let key = Key::from_blob(b"invalid".to_vec());
        assert!(key.public_point().is_err());
        assert!(key.sign(HashAlgorithm::SHA256, &[0; SCALAR_LEN]).is_err());
    }

    #[test]
    fn signer_new_rejects_invalid_blob_and_mismatched_public_key() -> Result<()> {
        let mut point_a = [0; POINT_LEN];
        point_a[0] = 4;
        point_a[1] = 1;
        let mut point_b = [0; POINT_LEN];
        point_b[0] = 4;
        point_b[1] = 2;

        let t = SystemTime::UNIX_EPOCH + Duration::from_hours(470_000);
        let public_a = openpgp_key(&point_a, t)?;

        assert!(Signer::new(Key::from_blob(b"invalid".to_vec()), public_a.clone()).is_err());
        Signer::verify_public(&public_a, &point_a)?;
        let Err(err) = Signer::verify_public(&public_a, &point_b) else {
            return Err(anyhow!("expected key mismatch error"));
        };
        assert!(err.to_string().contains("is not this Secure Enclave key"));
        Ok(())
    }
}
