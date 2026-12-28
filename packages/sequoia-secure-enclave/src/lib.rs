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
//! entitlement, is a Swift framework: `Enclave.swift` exports the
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
        ecdsa_signature(&ffi::sign_digest(&self.blob, &leftmost)?)
    }
}

/// NIST P-256 field prime `p = 2^256 - 2^224 + 2^192 + 2^96 - 1` (big-endian).
const P256_P: [u8; SCALAR_LEN] = [
    0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
];

/// NIST P-256 curve order `n` (big-endian, FIPS 186-5).
const P256_N: [u8; SCALAR_LEN] = [
    0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x00, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
    0xbc, 0xe6, 0xfa, 0xad, 0xa7, 0x17, 0x9e, 0x84, 0xf3, 0xb9, 0xca, 0xc2, 0xfc, 0x63, 0x25, 0x51,
];

/// Returns `true` when big-endian 256-bit integer `a` is strictly less than
/// `b`.
const fn lt_be32(a: &[u8], b: &[u8; SCALAR_LEN]) -> bool {
    if a.len() != SCALAR_LEN {
        return false;
    }
    let mut i = 0;
    while i < SCALAR_LEN {
        if a[i] != b[i] {
            return a[i] < b[i];
        }
        i += 1;
    }
    false
}

/// Returns `true` when `bytes` contains at least one non-zero byte.
fn is_nonzero(bytes: &[u8]) -> bool {
    bytes.iter().any(|&b| b != 0)
}

/// Checks the encoding before `CryptoKit` checks P-256 membership
/// (`0x04 || x || y`) with `x < p`, `y < p`, and at least one nonzero
/// coordinate.
fn validate_uncompressed_point(point: &[u8; POINT_LEN]) -> bool {
    let x = &point[1..=SCALAR_LEN];
    let y = &point[1 + SCALAR_LEN..];
    point[0] == 0x04 && is_nonzero(&point[1..]) && lt_be32(x, &P256_P) && lt_be32(y, &P256_P)
}

/// An uncompressed P-256 point as an OpenPGP ECDSA key.
///
/// # Errors
///
/// When `point` is not an uncompressed P-256 point (`0x04 || x || y` with
/// at least one nonzero coordinate), or when Sequoia rejects the key.
pub fn openpgp_key(
    point: &[u8; POINT_LEN],
    creation_time: SystemTime,
) -> Result<packet::Key<PublicParts, UnspecifiedRole>> {
    if !validate_uncompressed_point(point) || !ffi::on_curve(point) {
        return Err(anyhow!(
            "invalid uncompressed P-256 point (prefix 0x{:02x})",
            point[0]
        ));
    }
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

/// Returns the uncompressed point of a NIST P-256 ECDSA public key MPI.
fn public_key_point(mpis: &mpi::PublicKey) -> Option<&[u8]> {
    match mpis {
        mpi::PublicKey::ECDSA {
            curve: Curve::NistP256,
            q,
        } => Some(q.value()),
        _ => None,
    }
}

/// Returns `true` when `mpis` is a NIST P-256 ECDSA key matching
/// `actual_point`.
fn public_key_matches_point(mpis: &mpi::PublicKey, actual_point: &[u8; POINT_LEN]) -> bool {
    public_key_point(mpis) == Some(&actual_point[..])
}

/// Returns the uncompressed point of a NIST P-256 ECDSA key.
#[must_use]
pub fn point_of<P: KeyParts, R: KeyRole>(key: &packet::Key<P, R>) -> Option<&[u8]> {
    public_key_point(key.mpis())
}

/// Typed failure from [`leftmost_bits_checked`], separated from `anyhow`
/// formatting so Kani can verify the digest-length contract directly.
#[derive(Debug, PartialEq, Eq)]
enum DigestError {
    /// `digest.len()` did not match the declared hash algorithm's digest size.
    LengthMismatch { expected: usize, actual: usize },
    /// `digest` is shorter than P-256's 32-byte scalar length.
    TooShort { actual: usize },
}

/// The leftmost 256 bits of `digest`, returning `None` if `digest` is shorter
/// than 32 bytes.
fn leftmost_256(digest: &[u8]) -> Option<[u8; SCALAR_LEN]> {
    digest
        .get(..SCALAR_LEN)
        .and_then(|leftmost| <[u8; SCALAR_LEN]>::try_from(leftmost).ok())
}

/// Checks `digest` against `expected_size` (when known) and returns its
/// leftmost 256 bits.
fn leftmost_bits_checked(
    expected_size: Option<usize>,
    digest: &[u8],
) -> std::result::Result<[u8; SCALAR_LEN], DigestError> {
    if let Some(expected) = expected_size
        && digest.len() != expected
    {
        return Err(DigestError::LengthMismatch {
            expected,
            actual: digest.len(),
        });
    }
    leftmost_256(digest).ok_or(DigestError::TooShort {
        actual: digest.len(),
    })
}

/// The leftmost 256 bits of `digest`, which ECDSA on P-256 signs.
fn leftmost_bits(hash_algo: HashAlgorithm, digest: &[u8]) -> Result<[u8; SCALAR_LEN]> {
    leftmost_bits_checked(hash_algo.digest_size().ok(), digest).map_err(|err| match err {
        DigestError::LengthMismatch { expected, actual } => {
            anyhow!("expected a {expected}-byte {hash_algo} digest, got {actual} bytes")
        }
        DigestError::TooShort { actual } => anyhow!(
            "a {actual}-byte {hash_algo} digest is too short for P-256, which needs at least {SCALAR_LEN} bytes"
        ),
    })
}

/// Splits a raw ECDSA signature (`r || s`) into OpenPGP MPIs, returning `None`
/// if either scalar is outside `1..n` (invalid per FIPS 186-5).
fn split_ecdsa_signature(raw: &[u8; SIGNATURE_LEN]) -> Option<mpi::Signature> {
    let (r, s) = raw.split_at(SCALAR_LEN);
    if !is_nonzero(r) || !is_nonzero(s) || !lt_be32(r, &P256_N) || !lt_be32(s, &P256_N) {
        return None;
    }
    Some(mpi::Signature::ECDSA {
        r: mpi::MPI::new(r),
        s: mpi::MPI::new(s),
    })
}

/// An OpenPGP ECDSA signature from a raw one (r || s).
fn ecdsa_signature(raw: &[u8; SIGNATURE_LEN]) -> Result<mpi::Signature> {
    split_ecdsa_signature(raw)
        .ok_or_else(|| anyhow!("invalid ECDSA signature with out-of-range r or s"))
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
        if !public_key_matches_point(public.mpis(), actual_point) {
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
    fn mismatched_digest_length_for_hash_algo_is_refused() {
        assert!(leftmost_bits(HashAlgorithm::SHA512, &[0; 32]).is_err());
        assert!(leftmost_bits(HashAlgorithm::SHA1, &[0; 32]).is_err());
    }

    #[test]
    fn a_raw_signature_splits_into_r_and_s() -> Result<()> {
        let mut raw = [0; SIGNATURE_LEN];
        raw[31] = 1;
        raw[32] = 0xff;
        let signature = ecdsa_signature(&raw)?;
        let mpi::Signature::ECDSA { r, s } = &signature else {
            unreachable!("ecdsa_signature makes ECDSA signatures")
        };
        // MPIs drop leading zeros.
        assert_eq!(r.value(), [1]);
        assert_eq!(s.value().len(), SCALAR_LEN);
        Ok(())
    }

    #[test]
    fn zero_and_out_of_range_scalar_signatures_are_refused() {
        let mut zero_r = [0; SIGNATURE_LEN];
        zero_r[32] = 1;
        assert!(ecdsa_signature(&zero_r).is_err());

        let mut zero_s = [0; SIGNATURE_LEN];
        zero_s[31] = 1;
        assert!(ecdsa_signature(&zero_s).is_err());

        let mut r_eq_n = [0; SIGNATURE_LEN];
        r_eq_n[..SCALAR_LEN].copy_from_slice(&P256_N);
        r_eq_n[SIGNATURE_LEN - 1] = 1;
        assert!(ecdsa_signature(&r_eq_n).is_err());

        let mut s_eq_n = [0; SIGNATURE_LEN];
        s_eq_n[SCALAR_LEN - 1] = 1;
        s_eq_n[SCALAR_LEN..].copy_from_slice(&P256_N);
        assert!(ecdsa_signature(&s_eq_n).is_err());
    }

    #[test]
    fn openpgp_key_rejects_invalid_uncompressed_points() {
        let t = SystemTime::UNIX_EPOCH + Duration::from_hours(470_000);
        let mut bad_prefix = [0; POINT_LEN];
        bad_prefix[1] = 1;
        assert!(openpgp_key(&bad_prefix, t).is_err());

        let mut all_zero_coords = [0; POINT_LEN];
        all_zero_coords[0] = 4;
        assert!(openpgp_key(&all_zero_coords, t).is_err());

        let mut x_eq_p = [0; POINT_LEN];
        x_eq_p[0] = 4;
        x_eq_p[1..=SCALAR_LEN].copy_from_slice(&P256_P);
        x_eq_p[POINT_LEN - 1] = 1;
        assert!(openpgp_key(&x_eq_p, t).is_err());

        let mut y_eq_p = [0; POINT_LEN];
        y_eq_p[0] = 4;
        y_eq_p[SCALAR_LEN] = 1;
        y_eq_p[1 + SCALAR_LEN..].copy_from_slice(&P256_P);
        assert!(openpgp_key(&y_eq_p, t).is_err());
    }

    // Public P-256 generator, encoded uncompressed. No private key needed.
    const GENERATOR: [u8; POINT_LEN] = [
        0x04, 0x6b, 0x17, 0xd1, 0xf2, 0xe1, 0x2c, 0x42, 0x47, 0xf8, 0xbc, 0xe6, 0xe5, 0x63, 0xa4,
        0x40, 0xf2, 0x77, 0x03, 0x7d, 0x81, 0x2d, 0xeb, 0x33, 0xa0, 0xf4, 0xa1, 0x39, 0x45, 0xd8,
        0x98, 0xc2, 0x96, 0x4f, 0xe3, 0x42, 0xe2, 0xfe, 0x1a, 0x7f, 0x9b, 0x8e, 0xe7, 0xeb, 0x4a,
        0x7c, 0x0f, 0x9e, 0x16, 0x2b, 0xce, 0x33, 0x57, 0x6b, 0x31, 0x5e, 0xce, 0xcb, 0xb6, 0x40,
        0x68, 0x37, 0xbf, 0x51, 0xf5,
    ];

    #[test]
    fn the_openpgp_key_depends_on_the_creation_time() -> Result<()> {
        let point = GENERATOR;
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
    fn ffi_rejects_off_curve_point_with_valid_encoding() {
        let mut point = [0; POINT_LEN];
        point[0] = 4;
        point[SCALAR_LEN] = 1;
        point[POINT_LEN - 1] = 1;
        assert!(validate_uncompressed_point(&point));
        assert!(openpgp_key(&point, SystemTime::UNIX_EPOCH).is_err());
    }

    #[test]
    fn ffi_rejects_invalid_blob_for_public_point_and_sign() {
        let key = Key::from_blob(b"invalid".to_vec());
        assert!(key.public_point().is_err());
        assert!(key.sign(HashAlgorithm::SHA256, &[0; SCALAR_LEN]).is_err());
    }

    #[test]
    fn signer_new_rejects_invalid_blob_and_mismatched_public_key() -> Result<()> {
        let point_a = GENERATOR;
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

#[cfg(kani)]
mod proofs {
    use super::*;

    #[kani::proof]
    #[kani::unwind(66)]
    fn leftmost_256_matches_fips_186_5() {
        let raw: [u8; 128] = kani::any();
        let len: usize = kani::any();
        kani::assume(len <= raw.len());
        let digest = &raw[..len];

        match leftmost_256(digest) {
            None => {
                assert!(len < SCALAR_LEN);
            }
            Some(leftmost) => {
                assert!(len >= SCALAR_LEN);
                assert_eq!(&leftmost[..], &digest[..SCALAR_LEN]);
            }
        }
    }

    #[kani::proof]
    #[kani::unwind(66)]
    fn leftmost_bits_checked_enforces_hash_algorithm_digest_size() {
        let expected_size: Option<usize> = kani::any();

        let raw: [u8; 128] = kani::any();
        let len: usize = kani::any();
        kani::assume(len <= raw.len());
        let digest = &raw[..len];

        match leftmost_bits_checked(expected_size, digest) {
            Ok(leftmost) => {
                assert!(expected_size.is_none_or(|e| e == len));
                assert!(len >= SCALAR_LEN);
                assert_eq!(&leftmost[..], &digest[..SCALAR_LEN]);
            }
            Err(DigestError::LengthMismatch { expected, actual }) => {
                assert_eq!(expected_size, Some(expected));
                assert_eq!(actual, len);
                assert_ne!(len, expected);
            }
            Err(DigestError::TooShort { actual }) => {
                assert!(expected_size.is_none_or(|e| e == len));
                assert_eq!(actual, len);
                assert!(len < SCALAR_LEN);
            }
        }
    }

    // Independent numeric oracle: compare two 128-bit limbs, without using
    // the production byte comparator or its field/order byte arrays.
    fn limbs(bytes: &[u8]) -> (u128, u128) {
        (
            u128::from_be_bytes(bytes[..16].try_into().unwrap()),
            u128::from_be_bytes(bytes[16..].try_into().unwrap()),
        )
    }

    #[kani::proof]
    #[kani::unwind(67)]
    fn validated_point_preserves_full_65_byte_mpi_and_field_bounds() {
        let point: [u8; POINT_LEN] = kani::any();
        let prime = (
            0xffff_ffff_0000_0001_0000_0000_0000_0000,
            0x0000_0000_ffff_ffff_ffff_ffff_ffff_ffff,
        );
        let x = limbs(&point[1..33]);
        let y = limbs(&point[33..]);
        let valid = point[0] == 4 && (x != (0, 0) || y != (0, 0)) && x < prime && y < prime;
        assert_eq!(validate_uncompressed_point(&point), valid);
        if valid {
            let encoded = mpi::MPI::new(&point);
            assert_eq!(encoded.value(), &point[..]);
        }
    }

    #[kani::proof]
    #[kani::unwind(67)]
    fn public_key_point_matching_enforces_curve_and_exact_point() {
        let point_a: [u8; POINT_LEN] = kani::any();
        kani::assume(validate_uncompressed_point(&point_a));
        let point_b: [u8; POINT_LEN] = kani::any();

        let p256_mpis = mpi::PublicKey::ECDSA {
            curve: Curve::NistP256,
            q: mpi::MPI::new(&point_a),
        };
        assert_eq!(public_key_point(&p256_mpis), Some(&point_a[..]));
        assert_eq!(
            public_key_matches_point(&p256_mpis, &point_b),
            point_a == point_b
        );

        let other_curve = match kani::any::<u8>() {
            0 => Curve::NistP384,
            1 => Curve::NistP521,
            2 => Curve::BrainpoolP256,
            3 => Curve::BrainpoolP384,
            4 => Curve::BrainpoolP512,
            5 => Curve::Ed25519,
            6 => Curve::Cv25519,
            _ => Curve::Unknown(Box::default()),
        };
        let other = mpi::PublicKey::ECDSA {
            curve: other_curve,
            q: mpi::MPI::new(&point_a),
        };
        assert_eq!(public_key_point(&other), None);
        assert!(!public_key_matches_point(&other, &point_a));
        let ecdh = mpi::PublicKey::ECDH {
            curve: Curve::NistP256,
            q: mpi::MPI::new(&point_a),
            hash: HashAlgorithm::SHA256,
            sym: openpgp::types::SymmetricAlgorithm::AES256,
        };
        assert!(!public_key_matches_point(&ecdh, &point_a));
    }

    fn check_scalar(raw: &[u8], encoded: &[u8]) {
        assert!(!encoded.is_empty() && encoded.len() <= SCALAR_LEN);
        assert_ne!(encoded[0], 0);
        let padding = SCALAR_LEN - encoded.len();
        let i: usize = kani::any();
        kani::assume(i < SCALAR_LEN);
        assert_eq!(raw[i], if i < padding { 0 } else { encoded[i - padding] });
    }

    #[kani::proof]
    #[kani::unwind(34)]
    fn split_ecdsa_signature_rejects_out_of_range_and_preserves_bounds() {
        let raw: [u8; SIGNATURE_LEN] = kani::any();
        let r_slice = &raw[..SCALAR_LEN];
        let s_slice = &raw[SCALAR_LEN..];
        let order = (
            0xffff_ffff_0000_0000_ffff_ffff_ffff_ffff,
            0xbce6_faad_a717_9e84_f3b9_cac2_fc63_2551,
        );
        let r_valid = (0, 0) < limbs(r_slice) && limbs(r_slice) < order;
        let s_valid = (0, 0) < limbs(s_slice) && limbs(s_slice) < order;

        match split_ecdsa_signature(&raw) {
            None => {
                assert!(!r_valid || !s_valid);
            }
            Some(mpi::Signature::ECDSA { r, s }) => {
                assert!(r_valid && s_valid);
                check_scalar(r_slice, r.value());
                check_scalar(s_slice, s.value());
            }
            Some(_) => panic!("split_ecdsa_signature must return ECDSA"),
        }
    }
}
