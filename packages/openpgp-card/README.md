# openpgp-card

OpenPGP smartcard (YubiKey) tooling without GnuPG: [Sequoia](https://sequoia-pgp.org), card
administration, git signing and an SSH agent backed by the card.

## What it provides

- **Tools:** `sq` (Sequoia, built from crates.io against
  [mise](https://mise.jdx.dev)'s pinned `conda:openssl` via
  `vars.openssl_version`, which [mise-sparkle](../mise-sparkle) also uses,
  patched with [`packages/sequoia-keystore`](../sequoia-keystore) for the
  macOS `secure-enclave` backend, and installed into `~/.local/bin/sq`),
  [`oct`](https://codeberg.org/openpgp-card/openpgp-card) (card administration), [`oct-git`](https://codeberg.org/openpgp-card/oct-git) (git commit and tag signing as
  `gpg.program`) and [`ykman`](https://docs.yubico.com/software/yubikey/tools/ykman/).
- **The [SSH agent](src/main.rs)** combines card identities with a pinned
  Secure Enclave identity. [Bootstrap](mise.toml) installs it as
  `~/.local/bin/enclave-ssh-agent`.
- **Zsh completions**, in [`completions.toml`](completions.toml).

A user app pins the `oct-git` and
[`openpgp-card-ssh-agent`](https://codeberg.org/openpgp-card/ssh-agent)
forks and configures both LaunchAgents. Beyond the KDF PIN fix, the forks add:

- **Deterministic card preference order:** both tools read
  `OPENPGP_CARD_ORDER` (comma/whitespace-separated card idents) or, when unset,
  `$XDG_CONFIG_HOME/openpgp-card/card-order` (`~/.config/openpgp-card/card-order`,
  one ident per line, `#` comments allowed). Listed cards are tried in order;
  unlisted cards follow in PC/SC order.
- **Secure Enclave fallback in `oct-git`:** if no plugged-in OpenPGP card holds
  a matching signing subkey, `oct-git` falls back to `OCT_GIT_SQ_FALLBACK`
  (set by [`mise.toml`](mise.toml) to `~/.local/bin/sq`, which carries the
  Mac Secure Enclave + Touch ID backend).

## Runtime selection flow

```mermaid
flowchart TD
    Git["git commit / tag"] --> OctGit["oct-git (gpg.program)"]
    SSH["ssh / git push"] --> Front["enclave-ssh-agent"]
    Front -->|Card operations| Agent["openpgp-card-ssh-agent (launchd)"]

    Order["Card order: OPENPGP_CARD_ORDER or card-order"] -.-> OctGit
    Order -.-> Agent

    OctGit --> CardCheck{"Matching card plugged in?"}
    CardCheck -->|First in card-order| YKSign["YubiKey SIG (Keychain PIN + Touch)"]
    CardCheck -->|None| SECheck{"OCT_GIT_SQ_FALLBACK (sq) available?"}
    SECheck -->|Yes| SESign["Mac Secure Enclave (Touch ID)"]
    SECheck -->|No| Fail["Error: no signing key available"]

    Agent --> SSHSort["Sort plugged-in cards by card-order"]
    SSHSort --> YKAuth["First matching YubiKey AUT (Keychain PIN + Touch)"]
    Front -->|Matching P-256 key| Enclave["Secure Enclave via Touch ID"]
```

Which key to use, your card preference order, and whether git signs with it
belong to a user app. A Mac can also sign with a key in its Secure Enclave
([sequoia-secure-enclave](../sequoia-secure-enclave) and
[sequoia-keystore](../sequoia-keystore)), via `oct-git`'s `OCT_GIT_SQ_FALLBACK`
pointing at the mise-managed `~/.local/bin/sq`.

## Secure Enclave SSH fallback

The macOS [agent](src/main.rs) listens on a separate socket in a private
directory. A user app sets its arguments and points both `IdentityAgent` and
`SSH_AUTH_SOCK` there. The underlying card socket stays available independently.
The agent forwards card requests, deduplicates shared public keys, and places
the Touch ID identity before an optional backup card. If the card service is
unavailable, enumeration still returns the Enclave identity.

Configure the full authentication subkey fingerprint and creation time in
Unix seconds from the trusted public certificate. On discovery and signing,
the agent reconstructs the fingerprint from the public point and timestamp.
A missing or mismatched key is omitted. Rotate or remove this pin and the
server registration when retiring a key. SSH does not check OpenPGP expiry
or revocation.

The [wire adapter](src/protocol.rs) handles
[SSH agent messages](https://www.rfc-editor.org/rfc/rfc9987) and
[P-256 signatures](https://www.rfc-editor.org/rfc/rfc5656).
Only an exact key match requests Touch ID. Cancellation fails the request.
The SSH client decides whether to try another identity. Use `ssh-add -L`
to export the public key, register it with the destination, and separately
authorize it for organizations requiring SSO. Test locally with
`ssh-add -T /path/to/public-key.pub`.
