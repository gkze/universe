# Apple Secure Enclave backend

An Apple Secure Enclave backend for [Sequoia PGP](https://sequoia-pgp.org)'s
private key store (`sequoia-keystore`).

## How it works

Keys are NIST P-256 ECDSA signing keys created in the Mac's Secure Enclave
via [`sequoia-secure-enclave`](../../sequoia-secure-enclave)
(`sq-secure-enclave generate`). Each key is stored as CryptoKit's opaque
`dataRepresentation` blob in `<keystore>/secure-enclave/<fingerprint>.key`.

Because the Secure Enclave does not store OpenPGP metadata (such as key
creation time), the backend computes the keygrip from each blob's P-256
public point and matches it against the OpenPGP certificate store (`cert-d`).
A certificate store I/O error aborts discovery without publishing a partial
cache, so the next scan can retry even when the store tag is unchanged.
Directory entry, metadata and blob read errors also abort the scan and
preserve the previous device list. A missing backend directory clears it.
Malformed certificates and corrupt blobs are logged and skipped.
Touch ID approves each signature as an external side effect of signing.

[`src/backend_state.qnt`](src/backend_state.qnt) is a [Quint](https://quint-lang.org)
state-machine model of key discovery, `cert-d` tag-based cache invalidation,
and key-deletion invariants. It checks the source of each discovered key,
including corrupt and unrelated files with matching identifiers, and requires
a failed refresh to preserve the previous cache for a same-tag retry.
