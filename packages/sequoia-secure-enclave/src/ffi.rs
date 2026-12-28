//! The Secure Enclave, through the C functions `Enclave.swift` (beside this
//! file) exports.
//!
//! Each function returning bytes writes its result, or on failure an error
//! message, into `out` and its length into `length`, and returns 0 on success.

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

/// `CryptoKit` checks curve membership after Rust checks the encoding.
pub(crate) fn on_curve(point: &[u8; POINT_LEN]) -> bool {
    // SAFETY: the array supplies exactly POINT_LEN readable bytes for this
    // call.
    unsafe { enclave_validate_point(point.as_ptr()) == 1 }
}

unsafe extern "C" {
    fn enclave_validate_point(point: *const u8) -> i32;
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

/// Low-level failure from [`call_raw`], separated from `anyhow` formatting so
/// both unit tests (under Miri) and Kani proofs can verify it directly.
#[derive(Debug, PartialEq, Eq)]
enum CallError {
    /// The callee reported a negative output length.
    NegativeLength(isize),
    /// The callee returned status 0 but claimed more bytes than `BUFFER_LEN`.
    LengthExceedsCapacity(usize),
    /// The callee returned a non-zero status with a UTF-8 error message buffer.
    CalleeFailed(Vec<u8>),
}

/// Calls a C function with a fresh `BUFFER_LEN`-byte output buffer, returning
/// typed [`CallError`] without formatting.
fn call_raw(
    f: impl FnOnce(*mut u8, isize, *mut isize) -> i32,
) -> std::result::Result<Vec<u8>, CallError> {
    let mut out = vec![0_u8; BUFFER_LEN];
    let mut length: isize = 0;
    let Ok(capacity) = isize::try_from(out.len()) else {
        return Err(CallError::LengthExceedsCapacity(out.len()));
    };
    let status = f(out.as_mut_ptr(), capacity, &raw mut length);
    let Ok(written) = usize::try_from(length) else {
        return Err(CallError::NegativeLength(length));
    };
    if status == 0 {
        if written > BUFFER_LEN {
            return Err(CallError::LengthExceedsCapacity(written));
        }
        out.truncate(written);
        Ok(out)
    } else {
        out.truncate(written.min(BUFFER_LEN));
        Err(CallError::CalleeFailed(out))
    }
}

/// Calls a C function with a fresh output buffer.
fn call(f: impl FnOnce(*mut u8, isize, *mut isize) -> i32) -> Result<Vec<u8>> {
    call_raw(f).map_err(|err| match err {
        CallError::NegativeLength(len) => {
            anyhow!("Secure Enclave: invalid negative length {len}")
        }
        CallError::LengthExceedsCapacity(len) => {
            anyhow!("Secure Enclave: reported {len} bytes, exceeding {BUFFER_LEN}-byte buffer")
        }
        CallError::CalleeFailed(bytes) => {
            anyhow!("Secure Enclave: {}", String::from_utf8_lossy(&bytes))
        }
    })
}

/// Converts a raw FFI byte vector into a fixed-size array, returning the
/// actual length on mismatch.
fn parse_fixed<const N: usize>(bytes: Vec<u8>) -> std::result::Result<[u8; N], usize> {
    bytes.try_into().map_err(|v: Vec<u8>| v.len())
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
    parse_fixed::<POINT_LEN>(point)
        .map_err(|len| anyhow!("expected a {POINT_LEN}-byte point, got {len}"))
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
    parse_fixed::<SIGNATURE_LEN>(signature)
        .map_err(|len| anyhow!("expected a {SIGNATURE_LEN}-byte signature, got {len}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn call_raw_rejects_negative_length_and_overflow_on_success() {
        let neg = call_raw(|_, _, len| {
            // SAFETY: `call_raw` passes a valid writable `len` pointer.
            unsafe { *len = -1 };
            0
        });
        assert_eq!(neg, Err(CallError::NegativeLength(-1)));

        let too_large = call_raw(|_, _, len| {
            // SAFETY: `call_raw` passes a valid writable `len` pointer.
            unsafe { *len = isize::try_from(BUFFER_LEN + 1).unwrap_or(isize::MAX) };
            0
        });
        assert_eq!(
            too_large,
            Err(CallError::LengthExceedsCapacity(BUFFER_LEN + 1))
        );

        let err_clamped = call_raw(|out, _, len| {
            // SAFETY: `call_raw` passes a valid `BUFFER_LEN`-byte buffer.
            unsafe { *out = b'!' };
            // SAFETY: `call_raw` passes a valid writable `len` pointer.
            unsafe { *len = isize::try_from(BUFFER_LEN + 50).unwrap_or(isize::MAX) };
            1
        });
        assert!(
            matches!(err_clamped, Err(CallError::CalleeFailed(bytes)) if bytes.len() == BUFFER_LEN && bytes[0] == b'!')
        );
    }
}

#[cfg(kani)]
mod proofs {
    use super::*;

    #[kani::proof]
    #[kani::unwind(66)]
    fn call_raw_handles_adversarial_ffi_outputs() {
        let status: i32 = kani::any();
        let reported_len: isize = kani::any();
        let sample_byte: u8 = kani::any();
        let index: usize = kani::any();
        kani::assume(index < BUFFER_LEN);

        let result = call_raw(|out, capacity, length_ptr| {
            assert_eq!(capacity, isize::try_from(BUFFER_LEN).ok().unwrap_or(0));
            // SAFETY: `call_raw` passes a valid `BUFFER_LEN`-byte buffer.
            unsafe { *out.add(index) = sample_byte };
            // SAFETY: `call_raw` passes a valid writable `length_ptr`.
            unsafe { *length_ptr = reported_len };
            status
        });

        if reported_len < 0 {
            assert_eq!(result, Err(CallError::NegativeLength(reported_len)));
        } else if status != 0 {
            let Err(CallError::CalleeFailed(bytes)) = result else {
                panic!("callee failure must return error bytes");
            };
            assert_eq!(
                bytes.len(),
                usize::try_from(reported_len).unwrap().min(BUFFER_LEN)
            );
            if index < bytes.len() {
                assert_eq!(bytes[index], sample_byte);
            }
        } else if usize::try_from(reported_len).is_ok_and(|n| n > BUFFER_LEN) {
            assert!(
                matches!(result, Err(CallError::LengthExceedsCapacity(n)) if n == usize::try_from(reported_len).unwrap())
            );
        } else {
            let Ok(bytes) = result else {
                panic!("valid success response must return Ok");
            };
            assert_eq!(bytes.len(), usize::try_from(reported_len).unwrap_or(0));
            if index < bytes.len() {
                assert_eq!(bytes[index], sample_byte);
            }
        }
    }

    #[kani::proof]
    #[kani::unwind(68)]
    fn parse_fixed_enforces_exact_point_and_signature_lengths() {
        let raw: [u8; POINT_LEN + 1] = kani::any();
        let len: usize = kani::any();
        kani::assume(len <= raw.len());

        let point_res = parse_fixed::<POINT_LEN>(raw[..len].to_vec());
        match point_res {
            Ok(arr) => {
                assert_eq!(len, POINT_LEN);
                assert_eq!(&arr[..], &raw[..POINT_LEN]);
            }
            Err(actual) => {
                assert_ne!(len, POINT_LEN);
                assert_eq!(actual, len);
            }
        }

        let sig_res = parse_fixed::<SIGNATURE_LEN>(raw[..len].to_vec());
        match sig_res {
            Ok(arr) => {
                assert_eq!(len, SIGNATURE_LEN);
                assert_eq!(&arr[..], &raw[..SIGNATURE_LEN]);
            }
            Err(actual) => {
                assert_ne!(len, SIGNATURE_LEN);
                assert_eq!(actual, len);
            }
        }
    }
}
