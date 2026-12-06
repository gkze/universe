# user-gkze

Everything in universe that is specific to one person. A device names this
user by linking the directory into its `mise-config/conf.d/` as `user`, and
mise merges it with the person-neutral packages there.

## What it holds

- **Git** ([`files/git/`](files/git)): `user` is included last by [`packages/git`](../../packages/git)'s
  config. It sets OpenPGP signing through [`oct-git`](https://codeberg.org/openpgp-card/oct-git) and picks a profile by
  forge path (`github.com/gkze/` and `github.com/dmmulroy/` personal,
  `github.com/townco/` work). Each profile's email lives in an uncommitted
  `profiles/*.local` file.
- **SSH & card preference** ([`files/ssh/config`](files/ssh/config),
  [`files/environment.d/60-user.conf`](files/environment.d/60-user.conf),
  [`files/openpgp-card/card-order`](files/openpgp-card/card-order)): sets
  `SSH_AUTH_SOCK` to [`packages/openpgp-card`](../../packages/openpgp-card)'s
  agent, makes the card's authentication key the only client key, and orders
  dock YubiKeys ahead of the always-in 5C Nano.
- **[Zed](https://zed.dev)** ([`files/zed/settings.json`](files/zed/settings.json)):
  editor preferences, fonts and the extensions Zed installs.
- **Devin** ([`files/devin/settings.json`](files/devin/settings.json)):
  auto-switching [Catppuccin](https://catppuccin.com) Latte and Frappé themes,
  with a `final` hook installing `catppuccin.catppuccin-vsc`.
- **macOS** ([`mise.toml`](mise.toml)): the Dock's apps and tile size, trackpad speed, and
  Rex's terminal font.
- **Keychain-backed env vars** ([`mise.toml`](mise.toml)): `BASETEN_API_KEY` (for
  `baseten-cli`) and `RCLONE_PASSWORD_COMMAND` (for encrypted [rclone](https://rclone.org) config),
  both read from the macOS login Keychain so no secret lives in git or in an
  environment file. See
  [decisions.md](../../docs/decisions.md#basetens-key-keychain-and-mise-env-2026-11-28).
- **OpenCode** ([`mise.toml`](mise.toml), [`files/opencode/`](files/opencode)): the CLI and desktop app
  (OpenCode Dev) from the personal fork [`gkze/opencode`](https://github.com/gkze/opencode), plus Catppuccin Latte
  and Frappé theme files (`opencode/{latte,frappe}.json`). The CLI follows the
  fork's newest prerelease through `mise.lock`; the app is hash-pinned and
  updates itself from the fork's releases. The CLI's zsh completion is in
  [`completions.toml`](completions.toml).
- **Fonts:** Berkeley Mono, licensed and kept outside git;
  [`fonts/berkeley-mono.toml`](fonts/berkeley-mono.toml) records each file's SHA-256.
- **Identity** ([`identity/`](identity)): the OpenPGP identity, its policy and
  its ceremony and operations runbooks.

## First run

Before the first `mise bootstrap` (see the repository's
[first run](../../README.md#first-run)):

- **Berkeley Mono:** download the OTF build recorded in
  [`fonts/berkeley-mono.toml`](fonts/berkeley-mono.toml) from the U.S.
  Graphics account into `~/.local/share/fonts/berkeley-mono/`, and check each
  file's SHA-256 against it (`shasum -a 256`). The dotfiles phase copies them
  into `~/Library/Fonts`, and mise stops that whole phase when a source is
  missing.
- **Git emails:** create `~/.config/git/profiles/personal.local` and
  `town.local`, each setting `user.email`, before committing.
- **Keychain items:** seed `baseten-api-key` and `rclone-config` in the login
  Keychain (via `security add-generic-password -s <name> -a "$USER" -w` on
  stdin, never argv) from 1Password (`op read op://Employee/baseten-api-key/credential`
  and your rclone config password). Without `baseten-api-key`, mise can't
  render the config.

## Making your own

Copy this directory to `apps/user-<you>`, replace its contents with your own,
and link it as `conf.d/user` in your device. Nothing in `packages/` needs to
change.
