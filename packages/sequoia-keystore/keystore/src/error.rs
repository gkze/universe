use std::sync::Arc;
use std::sync::Mutex;

use crate::capnp_relay;
use crate::capnp_relay::CapnProtoRelay;

use crate::keystore;

#[derive(thiserror::Error, Debug)]
/// Errors returned from the keystore.
// There errors are also defined in keystore_protocol.capnp.  If you
// add a variant here, then you'll probably need to add it there as
// well.
pub enum Error {
    /// A requested key was not found.
    #[error("Unspecified error")]
    UnspecifiedError,

    #[error("Unspecified protocol error")]
    ProtocolError,

    /// An end of file condition was reached.
    ///
    /// This is also used for iterations to indicate that there are no
    /// more items.
    #[error("EOF")]
    EOF,

    /// A `capnp::Error` occurred.
    #[error("Internal RPC error")]
    RpcError(#[from] capnp::Error),

    // !!! If you add an error here, make sure you update the
    // following function.
}

impl Error {
    /// Converts an error returned via capnp to our local error type.
    pub fn from_capnp(_relay: Arc<Mutex<CapnProtoRelay>>,
                      _captable: &mut capnp_relay::CapTable,
                      err: keystore::error::Reader<'_>)
        -> anyhow::Error
    {
        match err.which() {
            Ok(keystore::error::Unspecified(())) => Error::UnspecifiedError.into(),
            Ok(keystore::error::Protocol(())) => Error::ProtocolError.into(),
            Ok(keystore::error::Eof(())) => Error::EOF.into(),
            Err(err) => {
                // The error is incorrectly formatted.  Turn that into
                // a protocol error.
                log::debug!("Protocol violation while parsing error: {}",
                            err);
                Error::ProtocolError.into()
            }
        }
    }
}

impl keystore::error::Builder<'_> {
    /// Sets the wire error from an `anyhow::Error`.
    ///
    /// This converts an error to the wire format.  This only handles
    /// the local error type, [`keystore::error::Error]`; everything
    /// else is mapped to [`Error::UnspecifiedError`].
    pub fn from_anyhow(&mut self, err: &anyhow::Error) {
        match err.downcast_ref::<Error>() {
            Some(Error::UnspecifiedError) =>
                self.set_unspecified(()),
            Some(Error::ProtocolError) =>
                self.set_protocol(()),
            Some(Error::EOF) =>
                self.set_eof(()),
            Some(Error::RpcError(_err)) =>
                self.set_protocol(()),
            None => {
                // This is the best we can do.
                self.set_unspecified(());
            }
        }
    }
}

impl From<capnp::NotInSchema> for Error {
    fn from(_: capnp::NotInSchema) -> Self {
        Error::ProtocolError
    }
}
