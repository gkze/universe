//! RFC 9987 agent messages and RFC 5656 P-256 encodings.
//! Card keys and signatures stay opaque to avoid a second crypto stack.

use anyhow::{Result, ensure};
use sequoia_openpgp::crypto::mpi;
use sequoia_secure_enclave::POINT_LEN;
use ssh_encoding::{Decode, Encode};
use tokio::{
    io::{AsyncReadExt as _, AsyncWriteExt as _},
    net::UnixStream,
};

pub(super) const FAILURE: u8 = 5;
pub(super) const LIST: u8 = 11;
const IDENTITIES: u8 = 12;
pub(super) const SIGN: u8 = 13;
const SIGNED: u8 = 14;
pub(super) const ADD_SMARTCARD: u8 = 20;
const ALGORITHM: &str = "ecdsa-sha2-nistp256";
const LIMIT: usize = 256 * 1024;

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Identity {
    pub credential: Vec<u8>,
    pub comment: Vec<u8>,
}

pub(super) async fn read(socket: &mut UnixStream) -> Result<Vec<u8>> {
    let len = usize::try_from(socket.read_u32().await?)?;
    ensure!((1..=LIMIT).contains(&len), "invalid frame length");
    let mut bytes = vec![0; len];
    let _ = socket.read_exact(&mut bytes).await?;
    Ok(bytes)
}

pub(super) async fn write(socket: &mut UnixStream, bytes: &[u8]) -> Result<()> {
    ensure!((1..=LIMIT).contains(&bytes.len()), "invalid frame length");
    socket.write_u32(bytes.len().try_into()?).await?;
    socket.write_all(bytes).await?;
    Ok(())
}

pub(super) fn identities(mut reply: &[u8]) -> Result<Vec<Identity>> {
    ensure!(u8::decode(&mut reply)? == IDENTITIES, "card listing failed");
    let count = u32::decode(&mut reply)?;
    ensure!(count <= 256, "too many card identities");
    let mut result = Vec::new();
    for _ in 0..count {
        result.push(Identity {
            credential: Vec::decode(&mut reply)?,
            comment: Vec::decode(&mut reply)?,
        });
    }
    ensure!(reply.is_empty(), "trailing identity data");
    Ok(result)
}

pub(super) fn answer(ids: &[Identity]) -> Result<Vec<u8>> {
    let mut reply = vec![IDENTITIES];
    ids.len().encode(&mut reply)?;
    for id in ids {
        id.credential.encode(&mut reply)?;
        id.comment.encode(&mut reply)?;
    }
    Ok(reply)
}

pub(super) fn public_key(point: &[u8; POINT_LEN]) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    ALGORITHM.encode(&mut bytes)?;
    "nistp256".encode(&mut bytes)?;
    point.encode(&mut bytes)?;
    Ok(bytes)
}

pub(super) fn sign_request(mut body: &[u8]) -> Result<(Vec<u8>, Vec<u8>, u32)> {
    let key = Vec::decode(&mut body)?;
    let data = Vec::decode(&mut body)?;
    let flags = u32::decode(&mut body)?;
    ensure!(body.is_empty(), "trailing signature data");
    Ok((key, data, flags))
}

pub(super) fn signature(sig: &mpi::Signature) -> Result<Vec<u8>> {
    let mpi::Signature::ECDSA { r, s } = sig else {
        anyhow::bail!("expected ECDSA");
    };
    let mut pair = Vec::new();
    for scalar in [r, s] {
        // The Enclave validates the scalar range. SSH mpints are signed.
        let value = scalar.value();
        ensure!(!value.is_empty() && value.len() <= 32, "invalid scalar");
        let pad = value[0] >= 128;
        (value.len() + usize::from(pad)).encode(&mut pair)?;
        if pad {
            pair.push(0);
        }
        pair.extend_from_slice(value);
    }
    let mut blob = Vec::new();
    ALGORITHM.encode(&mut blob)?;
    pair.encode(&mut blob)?;
    let mut reply = vec![SIGNED];
    blob.encode(&mut reply)?;
    Ok(reply)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ssh_scalars_are_positive_and_minimal() -> Result<()> {
        let sig = |r: u8| mpi::Signature::ECDSA {
            r: mpi::MPI::new(&[r]),
            s: mpi::MPI::new(&[0x81]),
        };
        let reply = signature(&sig(1))?;
        assert_eq!(reply[0], SIGNED);
        let blob = Vec::<u8>::decode(&mut &reply[1..])?;
        let mut bytes = blob.as_slice();
        assert_eq!(String::decode(&mut bytes)?, ALGORITHM);
        assert_eq!(
            Vec::<u8>::decode(&mut bytes)?,
            [0, 0, 0, 1, 1, 0, 0, 0, 2, 0, 129]
        );
        assert!(signature(&sig(0)).is_err());
        Ok(())
    }

    #[test]
    fn sign_frames_match_independent_wire_layout() -> Result<()> {
        for key_len in [0_u32, 1, 32, 256] {
            for data_len in [0_u32, 1, 65, 255] {
                let key = vec![7; usize::try_from(key_len)?];
                let data = vec![8; usize::try_from(data_len)?];
                let mut wire = key_len.to_be_bytes().to_vec();
                wire.extend_from_slice(&key);
                wire.extend_from_slice(&data_len.to_be_bytes());
                wire.extend_from_slice(&data);
                wire.extend_from_slice(&0x0102_0304_u32.to_be_bytes());
                assert_eq!(sign_request(&wire)?, (key, data, 0x0102_0304));
                for end in 0..wire.len() {
                    assert!(sign_request(&wire[..end]).is_err());
                }
            }
        }
        Ok(())
    }

    #[test]
    fn malformed_or_trailing_data_fails() -> Result<()> {
        let mut body = vec![0, 0, 0, 1, 7, 0, 0, 0, 1, 8, 0, 0, 0, 0];
        assert_eq!(sign_request(&body)?, (vec![7], vec![8], 0));
        assert!(sign_request(&body[..13]).is_err());
        body.push(0);
        assert!(sign_request(&body).is_err());
        assert!(identities(&[IDENTITIES, 0, 0, 0, 1]).is_err());
        assert!(identities(&[FAILURE]).is_err());
        Ok(())
    }
}
