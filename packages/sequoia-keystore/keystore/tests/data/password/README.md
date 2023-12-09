A keystore with some password-protected keys.

  - Frank's key is locked with the password "foo".

```
sq key generate --userid '<frank@example.org>' -o frank.pgp --expiry never --with-password
```

Files are named after the recipients (in the order of the PKESKs),
e.g., `for-alice.pgp`.  The content is the filename without the
extension plus a newline:

```
$ echo 123 | sq encrypt --recipient-file frank.pgp > for-frank.pgp
```

```text
$ sq inspect frank.pgp
frank.pgp: Transferable Secret Key.

    Fingerprint: D7347AEF97CCAF209FCC4DBBFEB42E3C9D46ED92
Public-key algo: EdDSA
Public-key size: 256 bits
     Secret key: Encrypted
  Creation time: 2024-01-15 09:00:22 UTC
      Key flags: certification

         Subkey: 5D05E0A24D11DD97C2C08588BC5F84DB378ED544
Public-key algo: EdDSA
Public-key size: 256 bits
     Secret key: Encrypted
  Creation time: 2024-01-15 09:00:22 UTC
      Key flags: authentication

         Subkey: 6428BE0964CF04D8A3972B45C695C3375D14D868
Public-key algo: EdDSA
Public-key size: 256 bits
     Secret key: Encrypted
  Creation time: 2024-01-15 09:00:22 UTC
      Key flags: signing

         Subkey: 9FB98AB6ADEBCCD0D11943258738B7C8950072AE
Public-key algo: ECDH
Public-key size: 256 bits
     Secret key: Encrypted
  Creation time: 2024-01-15 09:00:22 UTC
      Key flags: transport encryption, data-at-rest encryption

         UserID: <frank@example.org>
```
