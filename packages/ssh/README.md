# ssh

[OpenSSH](https://www.openssh.com) from [conda-forge](https://conda-forge.org) (upstream, with libfido2, not the OS copy) and the
person-neutral client config.

## What it provides

- **`~/.ssh/config`** ([`files/ssh/config`](files/ssh/config)): defaults that
  suit anyone. It includes `~/.ssh/config.d/user`, which a user app links
  with its keys and hosts.
- **`~/.ssh/known_hosts.d/universe`**
  ([`files/ssh/known_hosts`](files/ssh/known_hosts)): pinned host keys;
  `~/.ssh/known_hosts` stays local.
- **`home_allow_ssh`:** `~/.ssh`, which has no XDG location.

[openpgp-card](../openpgp-card) provides the combined card and Touch ID agent.
A user app selects its socket with `IdentityAgent` and `SSH_AUTH_SOCK`.
