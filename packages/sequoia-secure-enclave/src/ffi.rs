//! The Secure Enclave, through the C functions `Enclave.swift` (beside this
//! file) exports.
//!
//! Each function writes its result, or on failure an error message, into
//! `out` and its length into `length`, and returns 0 on success.

use anyhow::anyhow;
use sequoia_openpgp::Result;

/// An uncompressed P-256 point: 0x04 || x || y.
pub const POINT_LEN: usize = 65;
/// A raw P-256 signature: r || s.
pub const SIGNATURE_LEN: usize = 64;
/// A P-256 scalar, and the digest length the key signs.
pub const SCALAR_LEN: usize = 32;

/// Room for any result: a key blob is a few hundred bytes, an error message
/// is cut to fit.
const BUFFER_LEN: usize = 4096;

unsafe extern "C" {
    fn enclave_generate(out: *mut u8, capacity: isize, length: *mut isize) -> i32;
    fn enclave_public_point(
        blob: *const u8,
        blob_length: isize,
        out: *mut u8,
        capacity: isize,
        length: *mut isize,
    ) -> i32;
    fn enclave_sign_digest(
        blob: *const u8,
        blob_length: isize,
        digest: *const u8,
        digest_length: isize,
        out: *mut u8,
        capacity: isize,
        length: *mut isize,
    ) -> i32;
}

/// Calls a C function with a fresh output buffer.
fn call(f: impl FnOnce(*mut u8, isize, *mut isize) -> i32) -> Result<Vec<u8>> {
    let mut out = vec![0_u8; BUFFER_LEN];
    let mut length: isize = 0;
    let status = f(
        out.as_mut_ptr(),
        isize::try_from(out.len())?,
        &raw mut length,
    );
    out.truncate(usize::try_from(length)?.min(BUFFER_LEN));
    if status == 0 {
        Ok(out)
    } else {
        Err(anyhow!("Secure Enclave: {}", String::from_utf8_lossy(&out)))
    }
}

/// Creates a key in the Secure Enclave; returns `CryptoKit`'s data
/// representation of it.
pub(crate) fn generate() -> Result<Vec<u8>> {
    // SAFETY: `call` passes a writable buffer of `capacity` bytes and a
    // writable length, which is all the function writes to.
    call(|out, capacity, length| unsafe { enclave_generate(out, capacity, length) })
}

/// The public point of the key `blob` represents.
pub(crate) fn public_point(blob: &[u8]) -> Result<[u8; POINT_LEN]> {
    let blob_length = isize::try_from(blob.len())?;
    // SAFETY: `blob` is valid for `blob_length` bytes for the whole call;
    // `call` provides the output buffer and length.
    let point = call(|out, capacity, length| unsafe {
        enclave_public_point(blob.as_ptr(), blob_length, out, capacity, length)
    })?;
    point
        .try_into()
        .map_err(|p: Vec<u8>| anyhow!("expected a {POINT_LEN}-byte point, got {}", p.len()))
}

/// Signs `digest` with the key `blob` represents, after Touch ID.
pub(crate) fn sign_digest(blob: &[u8], digest: &[u8; SCALAR_LEN]) -> Result<[u8; SIGNATURE_LEN]> {
    let blob_length = isize::try_from(blob.len())?;
    let digest_length = isize::try_from(digest.len())?;
    // SAFETY: `blob` and `digest` are valid for their lengths for the whole
    // call; `call` provides the output buffer and length.
    let signature = call(|out, capacity, length| unsafe {
        enclave_sign_digest(
            blob.as_ptr(),
            blob_length,
            digest.as_ptr(),
            digest_length,
            out,
            capacity,
            length,
        )
    })?;
    signature
        .try_into()
        .map_err(|s: Vec<u8>| anyhow!("expected a {SIGNATURE_LEN}-byte signature, got {}", s.len()))
}
