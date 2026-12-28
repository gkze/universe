# OpenPGP identity policy (gkze)

What the personal PKI is, where each part lives, and the rules for using it.
Procedures live in [CEREMONY.md](CEREMONY.md) (one-time setup) and
[OPERATIONS.md](OPERATIONS.md) (routine and emergency work).

## Key hierarchy

```text
Primary key [C]  Ed25519, certification only, OFFLINE
├── [S] signing          Ed25519    → YubiKeys       → git commits & tags
├── [E] encryption       X25519     → all YubiKeys   → files & secrets
├── [A] authentication   Ed25519    → YubiKeys       → SSH (GitHub)
└── [S/A] fallback       NIST P-256 → Secure Enclave → Touch ID signing and SSH
```

- The primary key only certifies: it binds identities and subkeys, and
  extends or revokes them. It never signs data, never decrypts and never
  touches a networked session.
- YubiKey subkeys are generated offline and imported into the card's OpenPGP
  application (never generated on the card) so they can be restored from backup.
  Secure Enclave subkeys are generated inside each Mac's Secure Enclave and
  certified offline by the primary key (see [SECURE-ENCLAVE.md](SECURE-ENCLAVE.md)).
- The current hardware and subkey inventory lives in [README.md](README.md).

## Parameters

| Parameter           | Value                                                                                                                                | Reason                                                                                                                                                                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Implementation      | [Sequoia](https://sequoia-pgp.org) (`sq`) and [openpgp-card-tools](https://codeberg.org/openpgp-card/openpgp-card) (`oct`), no GnuPG | Modern, memory-safe; GnuPG's `scdaemon` would also take exclusive control of the card                                                                                                                                                                              |
| Profile             | `rfc4880` (v4 keys)                                                                                                                  | The YubiKey OpenPGP application (3.4) and GitHub expect v4                                                                                                                                                                                                         |
| Algorithms          | Ed25519 (C, S, A), X25519 (E) on YubiKeys; NIST P-256 (S, A) in Secure Enclave                                                       | Ed25519/X25519 are fast, constant-time, and supported on YubiKey firmware 5.2.3+; Apple's Secure Enclave supports NIST P-256 only                                                                                                                                  |
| `sq` crypto backend | `crypto-openssl`                                                                                                                     | Sequoia's well-supported backend (as in [Homebrew](https://brew.sh)'s `sq`). `sq` needs [OpenSSL](https://www.openssl.org) anyway for its DNS library, so it is built against [mise](https://mise.jdx.dev)'s pinned [conda-forge](https://conda-forge.org) OpenSSL |
| Primary expiry      | None                                                                                                                                 | It is offline; revocation, not expiry, is its safety valve                                                                                                                                                                                                         |
| Subkey expiry       | 2 years                                                                                                                              | Extended yearly from the offline primary, so a lost card's keys age out                                                                                                                                                                                            |

## Identities

User IDs on the certificate: the key holder's name with each verified email
address, personal and work. GitHub marks a signature "Verified" only when the
commit's author email is on the certificate and verified on the GitHub
account, so both addresses must be on both.

Email addresses are private: they never appear in this repository, including
in documentation and in the certificate (see [Publication](#publication)).

## YubiKey (OpenPGP application) policy

| Setting               | Value                                                     |
| --------------------- | --------------------------------------------------------- |
| PIN hardening (KDF)   | On, configured before any PIN is set                      |
| User PIN              | 8+ digits, changed from default                           |
| Admin PIN             | 8+ characters, distinct from the user PIN                 |
| Reset code            | Set, kept with the admin PIN                              |
| Touch: signing        | Cached (one touch covers 15 seconds)                      |
| Touch: authentication | Cached                                                    |
| Touch: encryption     | Cached                                                    |
| Touch: attestation    | Unchanged (never `Fixed`, which survives a factory reset) |

Multiple YubiKeys provide hardware redundancy and dock convenience (see
[README.md](README.md) for the provisioned cards and preference order).

## Where everything lives

| Item                                                | Location                                                                                                                       |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Primary secret key (passphrase-protected)           | Inside `gkze-backup.tar.pgp` on 3 exFAT USB drives, in 3 separate places; never on any computer after the ceremony             |
| Subkey secrets                                      | YubiKeys (also inside the backed-up key file); Mac Secure Enclave keys exist only inside that Mac's enclave as CryptoKit blobs |
| Key passphrase, backup passphrase, PINs, reset code | Personal password manager, plus a sealed paper copy stored apart from the USB drives                                           |
| Revocation certificate                              | Inside the backup archive, plus a printed copy stored apart from the drives                                                    |
| Public certificate                                  | GitHub (GPG keys), [keys.openpgp.org](https://keys.openpgp.org); the fingerprint in this repo                                  |

### Backup format

The backup is one archive (`tar` of the key, revocation certificate and
certificate) encrypted with `sq encrypt --with-password`: a standard OpenPGP
password-encrypted message (AES-256). Any OpenPGP implementation can decrypt
it on any OS, and exFAT drives are readable natively on macOS and Linux, so
recovery depends on no particular platform or tool. Two independent
passphrases protect the primary key: the backup passphrase, then the key's
own.

## Publication

The certificate contains the email identities, so it is **not committed**.
This repository records public fingerprints for
checking any copy of the certificate. The certificate itself is published to
GitHub (signing) and [keys.openpgp.org](https://keys.openpgp.org) (discovery), and the authentication
subkeys are registered separately as SSH public keys.

## Threat model and accepted risks

- **Network attackers:** the ceremony runs with networking off, in a RAM disk,
  followed by a reboot.
- **Malware on the daily machine:** cards require a PIN and physical touch.
  The Mac fallback requires Touch ID. Verify that a prompt corresponds to
  an operation you initiated.
- **Loss or theft of the card:** the PIN and KDF protect it; subkeys expire;
  revocation and restoring from backup are documented.
- **Accepted:** the ceremony runs on [Zeus](../../device-zeus), an MDM- and EDR-managed work Mac.
  Networking is off during generation, but root-level endpoint agents run
  locally. Accepted because the key holder also administers those agents and
  their policies.
- **Accepted:** every key's touch policy is Cached, decryption included. For
  15 seconds after a touch, malware on the daily machine could use the card
  without another touch. Accepted for convenience in batch operations.
- **Agents:** AI assistants and other automation never handle secret key
  material, passphrases or PINs. The key holder runs every step involving them.
