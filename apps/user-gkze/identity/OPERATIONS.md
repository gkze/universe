# Operations

Routine and emergency procedures for the identity described in
[POLICY.md](POLICY.md). Placeholders match [CEREMONY.md](CEREMONY.md).

## Offline sessions

Anything that uses the primary key happens offline: [CEREMONY.md](CEREMONY.md#2-go-offline) steps 2 (go
offline) and [3](CEREMONY.md#3-ram-disk-for-the-working-files) (RAM disk), then **open the backup** from one drive into the
RAM disk:

```sh
cd "$CER"
sq --home "$CER/sq" decrypt --output out/backup.tar \
  "$MNT/KEY-1/gkze-backup.tar.pgp"
tar -C out -xf out/backup.tar
```

This prompts for the backup passphrase and leaves `out/key-final.pgp`,
`out/rev.pgp` and `out/cert.pgp`. After changing the key, **write the backup**
back to all three drives with [CEREMONY.md step 8](CEREMONY.md#8-back-up-to-all-three-drives) (it re-creates and checks the
archive), and finish with [step 14](CEREMONY.md#14-clean-up).

## First-time setup after the ceremony

Online, with public material only:

1. **Record the fingerprint** in [README.md](README.md) (never the
   certificate, which contains the email addresses).

2. **GitHub.** Grant `gh` the key scopes, then upload the certificate as a GPG
   key and the authentication subkey as an SSH key:

   ```sh
   gh auth refresh -s admin:gpg_key,admin:public_key
   gh gpg-key add ~/Downloads/gkze-cert.pgp
   oct ssh --card <CARD> --key-only > ~/.ssh/id_gkze_card.pub
   gh ssh-key add ~/.ssh/id_gkze_card.pub --type authentication --title yubikey
   ```

   Both addresses must be verified on the GitHub account for signatures to
   show "Verified".

3. **[keys.openpgp.org](https://keys.openpgp.org).** Publish, then confirm each address from the
   verification emails (until then it serves the key without identities):

   ```sh
   sq network keyserver publish --server hkps://keys.openpgp.org \
     --cert-file ~/Downloads/gkze-cert.pgp
   ```

4. **Daily-use tooling** (git signing through `oct-git`, SSH through
   `enclave-ssh-agent` and its card backend) is configured in
   [the user app](../mise.toml). Follow the
   [SSH registration steps](../../../packages/openpgp-card/README.md#secure-enclave-ssh-fallback)
   for the separate Touch ID identity.

## Yearly: extend subkey expiry

Before the subkeys expire (set a reminder a month ahead). Pass `--key <fingerprint>`
for every active subkey you are extending (all YubiKey and Secure Enclave
subkeys listed in [README.md](README.md)). In an offline session, with the
backup opened:

```sh
sq --home "$CER/sq" key subkey expire \
  --cert-file out/key-final.pgp --key <SUBKEY-1> --key <SUBKEY-2> ... \
  --expiration 2y --output out/key-new.pgp
mv out/key-new.pgp out/key-final.pgp
sq --home "$CER/sq" key delete --cert-file out/key-final.pgp \
  --output out/cert.pgp --overwrite
```

Write the backup to all three drives, and keep a copy of `out/cert.pgp`. The
card needs no change: expiry lives in the certificate. Back online,
re-publish: delete the old GPG key on GitHub (`gh gpg-key list`,
`gh gpg-key delete <ID>`), add the new certificate, and publish it to
keys.openpgp.org as above.

## Yearly: verify the backups

This needs only the backup passphrase, so it can run online. For each drive,
in a RAM disk ([CEREMONY.md step 3](CEREMONY.md#3-ram-disk-for-the-working-files)):

```sh
sq decrypt --output "$CER/check.tar" \
  "$MNT/KEY-n/gkze-backup.tar.pgp"
tar -tf "$CER/check.tar"
```

Each must decrypt and list `key-final.pgp`, `rev.pgp` and `cert.pgp`. Replace
any drive that fails by copying the archive from a good one, then eject the
RAM disk.

## Provision a second YubiKey

In an offline session, with the backup opened, run [CEREMONY.md steps 9](CEREMONY.md#9-harden-the-cards-pin-handling-kdf) to
[13](CEREMONY.md#13-verify-the-card) against the new card. Both cards then hold the same subkeys and work
interchangeably.

## PIN problems

| Situation                        | Fix                                                                                                                                                                                                               |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| User PIN blocked (3 wrong tries) | `oct pin --card <CARD> reset-user-rc` (reset code) or `reset-user` (admin PIN)                                                                                                                                    |
| Reset code also blocked          | Use the admin PIN: `oct pin --card <CARD> reset-user`                                                                                                                                                             |
| Admin PIN blocked                | The card is unusable: `oct system factory-reset --card <CARD>`, then re-provision it from backup ([CEREMONY.md steps 9](CEREMONY.md#9-harden-the-cards-pin-handling-kdf) to [13](CEREMONY.md#13-verify-the-card)) |

## Lost or stolen YubiKey

The PIN, KDF and retry limits protect the subkeys, but treat any subkeys held
on the lost card as exposed. Check [README.md](README.md) to see which subkeys
lived on that card (only the shared encryption subkey affects other cards when
a card has its own signing and authentication subkeys). In an offline session:

1. Revoke the subkeys held on the lost card:

   ```sh
   sq --home "$CER/sq" key subkey revoke --cert-file out/key-final.pgp \
     --key <S> --key <E> --key <A> \
     --reason compromised --message "YubiKey lost" --output out/key-rev.pgp
   ```

2. Add new subkeys to the revoked-subkey certificate, then set their expiry:

   ```sh
   sq --home "$CER/sq" key subkey add --cert-file out/key-rev.pgp \
     --can-sign --cipher-suite cv25519 --expiration 2y --output out/k1.pgp
   sq --home "$CER/sq" key subkey add --cert-file out/k1.pgp \
     --can-encrypt universal --cipher-suite cv25519 --expiration 2y \
     --output out/k2.pgp
   sq --home "$CER/sq" key subkey add --cert-file out/k2.pgp \
     --can-authenticate --cipher-suite cv25519 --expiration 2y \
     --output out/key-final.pgp
   ```

3. Back up `key-final.pgp` and its extracted certificate to all three drives,
   and provision a replacement card ([CEREMONY.md steps 9](CEREMONY.md#9-harden-the-cards-pin-handling-kdf) to [13](CEREMONY.md#13-verify-the-card)).

4. Online: replace the GitHub GPG and SSH keys, and re-publish to
   keys.openpgp.org.

## Suspected compromise of the primary key

Revoke the whole identity with the printed revocation certificate or the copy
inside `gkze-backup.tar.pgp` (`out/rev.pgp` after opening the backup as in
[Offline sessions](#offline-sessions)), publish it everywhere the certificate
lives, and start a new identity with a fresh ceremony:

```sh
sq network keyserver publish --server hkps://keys.openpgp.org \
  --cert-file out/rev.pgp
```

On GitHub, delete the GPG key and the SSH key. The revocation certificate is
also the recovery path if all three drives are lost: the identity can't be
extended any more, but it can be retired cleanly.
