/// How secret key material is protected.
#[derive(Debug)]
pub enum Protection {
    // keystore_protocol.capnp Protection:

    /// The secret key material is unlocked.
    Unlocked,

    /// The secret key material is protected by a password.  It can
    /// be unlocked using the unlock interface.
    ///
    /// The string is an optional hint for the user.
    Password(Option<String>),
}
