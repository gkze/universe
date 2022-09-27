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

impl From<Error> for keystore::Error {
    fn from(err: Error) -> Self {
        match err {
            Error::UnspecifiedError => keystore::Error::Unspecified,
            Error::ProtocolError => keystore::Error::Protocol,
            Error::EOF => keystore::Error::Eof,
            _ => keystore::Error::Unspecified,
        }
    }
}

// Converts capnproto errors to Error.
impl From<keystore::Error> for anyhow::Error {
    fn from(error: keystore::Error) -> Self {
        match error {
            keystore::Error::Unspecified => Error::UnspecifiedError.into(),
            keystore::Error::Protocol => Error::ProtocolError.into(),
            keystore::Error::Eof => Error::EOF.into(),
        }
    }
}

impl From<capnp::NotInSchema> for Error {
    fn from(_: capnp::NotInSchema) -> Self {
        Error::ProtocolError
    }
}

impl From<anyhow::Error> for keystore::Error {
    fn from(err: anyhow::Error) -> Self {
        if let Ok(err) = err.downcast::<Error>() {
            err.into()
        } else {
            // This is the best we can do.
            keystore::Error::Unspecified
        }
    }
}
