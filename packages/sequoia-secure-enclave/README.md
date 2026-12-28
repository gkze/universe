# sequoia-secure-enclave

Keys in the Apple Secure Enclave for [Sequoia PGP](https://sequoia-pgp.org): NIST P-256 signing keys
that never leave the Mac's Secure Enclave, with Touch ID approving each
use. macOS only, so a package of its own; named after Sequoia, which it
extends.

It provides:

- **The library** (`sequoia_secure_enclave`): creates a key, presents it as
  an OpenPGP ECDSA key, and signs with it. Used by Sequoia's key store
  `secure-enclave` backend in
  [`packages/sequoia-keystore`](../sequoia-keystore).
- **`sq-secure-enclave generate | sq cert import`**: creates a key for
  `sq`, built and installed into `~/.local/bin/sq-secure-enclave` by
  [`mise.toml`](mise.toml). It saves the key's blob where the backend looks
  (`secure-enclave/<fingerprint>.key` in Sequoia's key store directory) and
  writes a minimal certificate for the key, which `sq cert import` adds to
  the certificate store so that `sq key subkey bind` can find it. After
  that, `sq` binds and signs with it like any other key. Build it with the
  `tool` and `crypto-openssl` features.

## How it fits together

| Part                                                                                             | Role                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`src/Enclave.swift`](src/Enclave.swift)                                                         | [CryptoKit](https://developer.apple.com/documentation/cryptokit) functions to create a key, extract or validate a public point and sign a digest       |
| [`tests/EnclaveShimTests/EnclaveShimTests.swift`](tests/EnclaveShimTests/EnclaveShimTests.swift) | Swift Testing unit tests for `OutputBuffer`, `PrecomputedDigest`, and C ABI guard rails                                                                |
| [`src/ffi.rs`](src/ffi.rs)                                                                       | The safe Rust side of those functions, with [Kani](https://model-checking.github.io/kani/) proofs over adversarial FFI outputs and fixed-size decoding |
| [`src/lib.rs`](src/lib.rs)                                                                       | Keys, their OpenPGP form, a Sequoia signer, and Kani proofs over FIPS 186-5 digest, P-256 point, key-match, and ECDSA scalar invariants                |
| [`src/main.rs`](src/main.rs)                                                                     | `sq-secure-enclave`                                                                                                                                    |
| [`src/save_blob.qnt`](src/save_blob.qnt)                                                         | [Quint](https://quint-lang.org) state-machine model of atomic key-blob persistence                                                                     |
| [`Package.swift`](Package.swift), [`build.rs`](build.rs)                                         | Build `Enclave.swift` with [swift-rs](https://github.com/Brendonovich/swift-rs) and link it, with the Swift runtime, in                                |

Kani checks the production 4,096-byte adapter with symbolic status, length
and byte position, fixed-size decoding through 66 bytes, digests through
128 bytes with arbitrary declared sizes, and exact scalar encoding. The
point proof covers encoding and field bounds. Runtime tests exercise curve
membership through CryptoKit. See the [model assumptions](../../docs/architecture.md#formal-verification)
for crash recovery and simulation limits.

CryptoKit is the only interface to the Secure Enclave that needs no
entitlement, and it's Swift-only, hence the Swift file. A key is kept as
CryptoKit's data representation: an opaque blob only that Mac's Secure
Enclave can use. It isn't secret, but losing it loses the key.

ECDSA on P-256 signs a 256-bit digest; a longer one (`sq` uses SHA-512) is
cut to its leftmost 256 bits, as ECDSA specifies.
