# Secure Enclave signing subkey

Adds a NIST P-256 signing subkey whose private key lives in this Mac's
Secure Enclave, certified by the offline primary. Touch ID (built-in sensor
or Magic Keyboard) approves each signature. The key never leaves the Secure
Enclave, so each Mac gets its own subkey.

Everything but creating the key is `sq`: the key store's `secure-enclave`
backend makes the key usable to `sq key subkey bind` and `sq sign`. See
[decisions.md](../../../docs/decisions.md#secure-enclave-signing-a-sequoia-key-store-backend-2026-11-24) for the pieces.

**Prerequisites:** `sq-secure-enclave` from [`packages/sequoia-secure-enclave`](../../../packages/sequoia-secure-enclave)
and `sq` from [`packages/openpgp-card`](../../../packages/openpgp-card) (built
from crates.io against [`packages/sequoia-keystore`](../../../packages/sequoia-keystore)
with the `secure-enclave` backend, both installed into `~/.local/bin` via
[mise](https://mise.jdx.dev)).

The key holder runs every step that touches the primary key. Variables as in
[CEREMONY.md](CEREMONY.md).

## 1. Create the Secure Enclave key (online)

```sh
sq-secure-enclave generate | sq cert import
sq key list
```

`generate` asks for Touch ID once. It saves the key's blob for the key store
(`secure-enclave/<fingerprint>.key` in Sequoia's key store directory) and
writes a minimal certificate for it, which `sq cert import` adds to the
certificate store so `sq` can find it. Write down the fingerprint: `sq key
list` shows it under `@secure-enclave`. The blob isn't secret, but losing it
loses the key. The key accepts any enrolled fingerprint, with no password
fallback.

## 2. Offline session and restore

Follow [CEREMONY.md steps 2](CEREMONY.md#2-go-offline) (go offline) and
[3](CEREMONY.md#3-ram-disk-for-the-working-files) (RAM disk),
then restore one backup:

```sh
sq --home "$CER/sq" decrypt --output out/backup.tar \
  "$MNT/KEY-1/gkze-backup.tar.pgp"
tar -C out -xf out/backup.tar
sq --home "$CER/sq" inspect out/key-final.pgp
```

Check the primary fingerprint against [README.md](README.md), and note the
signing subkey's expiration date.

## 3. Bind (Touch ID, then the key passphrase)

Without `--home`: the Secure Enclave key is in the normal Sequoia home. `sq`
reads the primary from the file and writes only `--output`.

```sh
sq key subkey bind --cert-file out/key-final.pgp --key <SE-FINGERPRINT> \
  --can-sign --expiration <SIGNING-SUBKEY-EXPIRATION> \
  --output out/key-se.pgp
sq --home "$CER/sq" inspect out/key-se.pgp
```

Touch ID approves the back-signature; the passphrase unlocks the primary for
the binding. Expect the new subkey: ECDSA, NIST P-256, `signing`, no secret
key, expiring with the others.

## 4. Replace the backups

```sh
mv out/key-se.pgp out/key-final.pgp
sq --home "$CER/sq" key delete --cert-file out/key-final.pgp \
  --output out/cert.pgp --overwrite
rm out/backup.tar
tar -C out -cf out/backup.tar key-final.pgp rev.pgp cert.pgp
sq --home "$CER/sq" encrypt --with-password --without-signature \
  --output out/gkze-backup.tar.pgp out/backup.tar
```

Copy to and check every drive exactly as in [CEREMONY.md step 8](CEREMONY.md#8-back-up-to-all-three-drives).
The revocation certificate is unchanged; no reprint.

## 5. Clean up and go online

[CEREMONY.md steps 14](CEREMONY.md#14-clean-up) and [15](CEREMONY.md#15-back-online) (this copies `out/cert.pgp` to
`~/Downloads/gkze-cert.pgp`).

## 6. Smoke test and publish

```sh
C=~/Downloads/gkze-cert.pgp
sq cert import "$C"
echo test > /tmp/se-test.txt
sq sign --signer <PRIMARY-FINGERPRINT> --signature-file /tmp/se-test.sig \
  /tmp/se-test.txt
sq verify --signer-file "$C" --signature-file /tmp/se-test.sig /tmp/se-test.txt
sq network keyserver publish --cert-file "$C"
```

`sq sign` uses the Secure Enclave subkey, the one signing subkey whose
secret is in the key store, after Touch ID. On GitHub (Settings, SSH and
GPG keys), delete the old GPG key and add the updated certificate; existing
commits keep their verified status.

## Current status

- Bound on 2026-12-02 and published to
  [keys.openpgp.org](https://keys.openpgp.org) and GitHub (`0B79A530...` for
  signing, `B81D0DFA...` for signing/authentication; listed in
  [README.md](README.md)).
- Git signing automatically falls back to this subkey via `oct-git`'s
  `OCT_GIT_SQ_FALLBACK` (pointing at `~/.local/bin/sq`) when no matching
  YubiKey is plugged in (see [`packages/openpgp-card`](../../../packages/openpgp-card)).
- The Secure Enclave signs only (CryptoKit's key agreement does not match
  OpenPGP's ECDH), so decryption remains on the three YubiKeys via the shared
  `9069A2D6...` subkey.
