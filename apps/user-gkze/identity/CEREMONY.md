# Key ceremony runbook

One-time generation of the OpenPGP identity described in
[POLICY.md](POLICY.md), and provisioning of the YubiKey. The key holder runs
every step; no agent or automation handles secret material.

Commands were checked against `sq` 1.5.0 and `oct` 0.11.16 (installed by mise)
and rehearsed end to end with a throwaway key, except the card-writing steps.

Placeholders: `<NAME>` is the key holder's name, `<PERSONAL_EMAIL>` and
`<WORK_EMAIL>` the two addresses, `<CARD>` the card identifier from
`oct list` (`0006:` followed by the serial number), `<S>`, `<E>` and `<A>` the
subkey fingerprints from step 5.

Works on macOS and Linux. Where commands differ, both are given; elsewhere they
use two variables, set once at the start of the session:

| Variable | Meaning                    | macOS               | Linux                                  |
| -------- | -------------------------- | ------------------- | -------------------------------------- |
| `CER`    | RAM disk for working files | `/Volumes/ceremony` | `/mnt/ceremony`                        |
| `MNT`    | Where the USB drives mount | `/Volumes`          | `/run/media/$USER` (desktop automount) |

```sh
CER=/Volumes/ceremony MNT=/Volumes            # macOS
CER=/mnt/ceremony MNT=/run/media/$USER        # Linux
```

## 0. Before the session (online)

- [ ] `mise install` has run; `sq version` reports 1.5.0+ with the OpenSSL
      backend, and `oct --version` 0.11.16+.
- [ ] Three USB drives at hand, labelled `KEY-1`, `KEY-2`, `KEY-3`.
- [ ] The YubiKey is plugged in and `oct status --card <CARD>` shows all three
      key slots `[unset]`. If not, stop: the card is not blank.
- [ ] Two passphrases are chosen and stored in the personal password
      manager: the **key passphrase** (protects the secret key) and the
      **backup passphrase** (encrypts the backup archive). So are a new user
      PIN (8+ digits), admin PIN (8+ characters) and reset code.
- [ ] Nothing else is running that doesn't need to be.

## 1. Format the USB drives (exFAT)

exFAT is read and written natively by macOS and Linux. The drives themselves
are not encrypted; the backup archive on them is (step 8).

For each drive, plug it in and identify it. This erases the drive, so check
the identifier twice.

macOS:

```sh
diskutil list external
diskutil eraseDisk ExFAT KEY-1 GPT /dev/diskN
```

Linux (`exfatprogs` and `gdisk` packages), as root:

```sh
lsblk -o NAME,SIZE,MODEL,TRAN
sgdisk --zap-all /dev/sdX
sgdisk --new=1:0:0 --typecode=1:0700 --change-name=1:KEY-1 /dev/sdX
mkfs.exfat -L KEY-1 /dev/sdX1
```

Repeat with `KEY-2` and `KEY-3`, and leave all three mounted (on Linux, unplug
and replug each so the desktop mounts it under `$MNT`).

## 2. Go offline

macOS:

```sh
networksetup -setairportpower en0 off
networksetup -listallhardwareports
```

Linux (NetworkManager):

```sh
nmcli networking off
ip -brief link
```

Confirm no other interface (Ethernet, Thunderbolt bridge, phone tethering) is
connected or up. Bluetooth may stay on for the keyboard.

## 3. RAM disk for the working files

macOS:

```sh
DEV=$(diskutil image attach --noMount ram://1048576 | awk '{print $1}')
diskutil erasevolume APFS ceremony "$DEV"
```

`diskutil image attach` prints the device followed by tabs; `awk` keeps only
the device (`/dev/diskN`). Check that `/Volumes/ceremony` now exists before
going on.

Linux. Also turn swap off for the session, so no working memory reaches disk
(macOS encrypts its swap):

```sh
sudo swapoff -a
sudo mkdir -p "$CER"
sudo mount -t tmpfs -o "size=512m,mode=700,uid=$(id -u),gid=$(id -g)" \
  tmpfs "$CER"
```

Then, on both:

```sh
cd "$CER"
mkdir -m 700 sq out
```

All `sq` state for the session lives in `$CER/sq` (`--home`), so nothing is
written to the normal key store.

## 4. Generate the key

```sh
sq --home "$CER/sq" key generate --own-key \
  --userid "<NAME> <<PERSONAL_EMAIL>>" \
  --userid "<NAME> <<WORK_EMAIL>>" \
  --profile rfc4880 --cipher-suite cv25519 --expiration never \
  --output out/key.pgp --rev-cert out/rev.pgp
```

`sq` prompts for the key passphrase twice. Use `--userid`, not `--name` and
`--email`: those create separate name-only and email-only identities.

## 5. Check the structure

```sh
sq --home "$CER/sq" inspect out/key.pgp
```

Expect:

| Key     | Algorithm         | Key flags                                       |
| ------- | ----------------- | ----------------------------------------------- |
| Primary | Ed25519           | `certification` only                            |
| Subkey  | Ed25519           | `signing`                                       |
| Subkey  | Curve25519 (ECDH) | `transport encryption, data-at-rest encryption` |
| Subkey  | Ed25519           | `authentication`                                |

Every key shows `Secret key: Encrypted`, and both user IDs are listed. Write
down the primary fingerprint and the three subkey fingerprints.

## 6. Set subkey expiry to two years

```sh
sq --home "$CER/sq" key subkey expire --cert-file out/key.pgp \
  --key <S> --key <E> --key <A> --expiration 2y --output out/key-final.pgp
sq --home "$CER/sq" inspect out/key-final.pgp
```

Confirm each subkey shows an expiration two years out, and the primary none.

## 7. Extract the public certificate

```sh
sq --home "$CER/sq" key delete --cert-file out/key-final.pgp --output out/cert.pgp
sq --home "$CER/sq" inspect out/cert.pgp
```

It must report `OpenPGP Certificate` (no secret keys).

## 8. Back up to all three drives

Bundle the key, revocation certificate and certificate, and encrypt the bundle
with the backup passphrase. The result is a standard OpenPGP password-encrypted
message (AES-256), which any OpenPGP implementation can decrypt on any OS.

```sh
tar -C out -cf out/backup.tar key-final.pgp rev.pgp cert.pgp
sq --home "$CER/sq" encrypt --with-password --without-signature \
  --output out/gkze-backup.tar.pgp out/backup.tar
for d in KEY-1 KEY-2 KEY-3; do cp out/gkze-backup.tar.pgp "$MNT/$d/"; done
```

`sq encrypt` prompts for the backup passphrase twice. Then test every copy by
decrypting it and comparing it with the original:

```sh
for d in KEY-1 KEY-2 KEY-3; do
  sq --home "$CER/sq" decrypt --output out/check.tar \
    "$MNT/$d/gkze-backup.tar.pgp" --overwrite &&
    cmp out/backup.tar out/check.tar && echo "$d: OK"
done
```

Each drive must print `OK`.

**One drive at a time** (fewer ports): set `d=KEY-1`, plug that drive in, run
the copy and check for it alone, then eject it (macOS `diskutil eject
"$MNT/$d"`, Linux `sudo umount "$MNT/$d"`) and repeat with `KEY-2` and
`KEY-3`. Keep the RAM disk mounted until all three are done.

Print `out/rev.pgp` (it is plain text) on a
printer that is not on a network, and label it with the primary fingerprint
and date.

## 9. Harden the card's PIN handling (KDF)

This must happen while the card still has its factory PINs (user `123456`,
admin `12345678`).

```sh
oct system kdf-setup --card <CARD>
```

## 10. Import the subkeys

```sh
oct admin --card <CARD> import \
  --sig-fp <S> --dec-fp <E> --aut-fp <A> out/key-final.pgp
```

`oct` prompts for the admin PIN (still the default) and the key passphrase.
The primary key is never imported.

## 11. Touch policies

```sh
oct admin --card <CARD> touch --key SIG --policy Cached
oct admin --card <CARD> touch --key AUT --policy Cached
oct admin --card <CARD> touch --key DEC --policy Cached
```

Never set `Fixed` or `Cached-Fixed` on `ATT`; they survive a factory reset.

## 12. Cardholder name and PINs

```sh
oct admin --card <CARD> name "<NAME>"
oct pin --card <CARD> set-admin
oct pin --card <CARD> set-user
oct pin --card <CARD> set-reset
```

Each prompts for the current and new value.

## 13. Verify the card

```sh
oct status --card <CARD>
```

The three slots must show the `<S>`, `<E>` and `<A>` fingerprints, and the
remaining attempts must be 3 for user, admin and reset code.

## 14. Clean up

Keep a copy of the public certificate (safe to keep anywhere):

```sh
cp out/cert.pgp ~/Downloads/gkze-cert.pgp
cd /
```

Then unmount the drives and discard the RAM disk, which releases its memory.

macOS:

```sh
for d in KEY-1 KEY-2 KEY-3; do diskutil eject "$MNT/$d"; done
diskutil eject "$CER"
```

Linux:

```sh
for d in KEY-1 KEY-2 KEY-3; do sudo umount "$MNT/$d"; done
sudo umount "$CER"
sudo swapon -a
```

Reboot. Store the drives in their three locations and the printed revocation
certificate apart from them.

## 15. Back online

macOS: `networksetup -setairportpower en0 on`. Linux: `nmcli networking on`.
The remaining steps use public material only and are covered in
[OPERATIONS.md](OPERATIONS.md#first-time-setup-after-the-ceremony).
