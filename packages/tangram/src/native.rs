//! Node-API bindings to upstream `tangram_client` for `@universe/tangram`.
//!
//! Talks directly to a running Tangram daemon over its Unix domain socket
//! (`http+unix://<socketPath>`) using upstream's own typed client protocol,
//! avoiding hand-rolled HTTP/SSE parsing and per-file `tg` subprocess spawns.

use std::path::PathBuf;

use napi::{Error, Result, Status};
use napi_derive::napi;
use tangram_client::prelude::*;
use tangram_uri::Uri;

/// Health response returned by `GET /health` via `tangram_client::Client`.
#[napi(object)]
#[derive(Debug)]
pub struct NativeHealth {
    /// Tangram daemon version string.
    pub version: String,
}

fn connect_unix(socket_path: &str) -> Result<tg::Client> {
    let url = Uri::builder()
        .scheme("http+unix")
        .authority(socket_path)
        .path("")
        .build()
        .map_err(|err| Error::new(Status::InvalidArg, format!("invalid socket URI: {err}")))?;
    tg::Client::new(tg::Arg {
        url: Some(url),
        ..tg::Arg::default()
    })
    .map_err(|err| {
        Error::new(
            Status::GenericFailure,
            format!("failed to construct client: {err}"),
        )
    })
}

/// Query Tangram daemon health over its Unix domain socket.
///
/// # Errors
///
/// Returns a `napi::Error` if the socket URI is invalid or the daemon is unreachable.
#[napi]
pub async fn native_health(socket_path: String) -> Result<NativeHealth> {
    let client = connect_unix(&socket_path)?;
    let health = client
        .health(tg::health::Arg::default())
        .await
        .map_err(|err| Error::new(Status::GenericFailure, format!("health failed: {err}")))?;
    Ok(NativeHealth {
        version: health.version.unwrap_or_default(),
    })
}

/// Check in a file or directory path over Tangram's Unix domain socket (`--no-lock`).
///
/// Returns the bare content-addressed artifact ID (`fil_...` or `dir_...`).
///
/// # Errors
///
/// Returns a `napi::Error` if the socket URI is invalid or check-in fails.
#[napi]
pub async fn native_checkin(socket_path: String, abs_path: String) -> Result<String> {
    let client = connect_unix(&socket_path)?;
    let arg = tg::checkin::Arg {
        options: tg::checkin::Options {
            lock: None,
            ..tg::checkin::Options::default()
        },
        path: PathBuf::from(&abs_path),
        updates: Vec::new(),
    };
    let output = tg::checkin::checkin_with_instance(&client, arg)
        .await
        .map_err(|err| {
            Error::new(
                Status::GenericFailure,
                format!("checkin failed for {abs_path}: {err}"),
            )
        })?;
    Ok(output.artifact.node.to_string())
}
