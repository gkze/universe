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
- **The `openpgp-card-ssh-agent` LaunchAgent:** an SSH agent backed by the
  card's authentication subkey, at `~/.ssh/openpgp-card-agent.sock`.
- **Zsh completions**, in [`completions.toml`](completions.toml).

`oct-git` and the SSH agent are built from forks pinned on their
`fix/kdf-pin-verification` branches; see [`mise.toml`](mise.toml). Beyond the
KDF PIN fix, the forks add:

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
    SSH["ssh / git push"] --> Agent["openpgp-card-ssh-agent (launchd)"]

    Order["Card order: OPENPGP_CARD_ORDER or card-order"] -.-> OctGit
    Order -.-> Agent

    OctGit --> CardCheck{"Matching card plugged in?"}
    CardCheck -->|First in card-order| YKSign["YubiKey SIG (Keychain PIN + Touch)"]
    CardCheck -->|None| SECheck{"OCT_GIT_SQ_FALLBACK (sq) available?"}
    SECheck -->|Yes| SESign["Mac Secure Enclave (Touch ID)"]
    SECheck -->|No| Fail["Error: no signing key available"]

    Agent --> SSHSort["Sort plugged-in cards by card-order"]
    SSHSort --> YKAuth["First matching YubiKey AUT (Keychain PIN + Touch)"]
```

Which key to use, your card preference order, and whether git signs with it
belong to a user app. A Mac can also sign with a key in its Secure Enclave
([sequoia-secure-enclave](../sequoia-secure-enclave) and
[sequoia-keystore](../sequoia-keystore)), via `oct-git`'s `OCT_GIT_SQ_FALLBACK`
pointing at the mise-managed `~/.local/bin/sq`.
