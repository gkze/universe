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
  agent. It prefers the 5C Nano, then the 5C NFC, then Touch ID, with the
  USB-A card retained as a backup. See the [identity policy](identity/README.md#hardware-preference-order).
- **[Zed](https://zed.dev)** ([`files/zed/settings.json`](files/zed/settings.json)):
  editor preferences, fonts and the extensions Zed installs.
- **T3 Code** ([theme sources](files/t3-code/)) follows system appearance with
  Catppuccin Latte and Frappé. Both themes share a palette and CSS. The default
  adds motion when the OS allows it. Quit T3 Code before applying dotfiles.
  mise renders both themes and merges the UI preferences and sidebar layout
  into T3's settings. Edit the sources here to keep changes across deployments.
- **Devin** ([`files/devin/settings.json`](files/devin/settings.json)):
  auto-switching [Catppuccin](https://catppuccin.com) Latte and Frappé themes,
  with a `final` hook installing `catppuccin.catppuccin-vsc`.
- **macOS** ([`mise.toml`](mise.toml)): the Dock's apps and tile size, trackpad speed, and
  Rex's terminal font.
- **Keychain-backed environment** ([`mise.toml`](mise.toml)) exports
  `BASETEN_API_KEY`, `DEEPSEEK_API_KEY`, and `PARTICLE_API_KEY` to activated
  shells. The `credentials-env` LaunchAgent publishes each key independently
  at login. Missing keys leave the corresponding variables empty so
  a new workstation can activate the profile before enrollment.
  All apps launched in the session can read them. [rclone](https://rclone.org)
  reads its password on demand through `RCLONE_PASSWORD_COMMAND`.
  See [the credential decision](../../docs/decisions.md#shared-keychain-agent-2026-12-14).
- **OpenCode themes** ([`files/opencode/`](files/opencode)): Catppuccin Latte
  and Frappé theme files (`opencode/{latte,frappe}.json`) for the OpenCode CLI
  that [`packages/coding-agents`](../../packages/coding-agents) installs.
- **OpenCodex & Magpie** ([`mise.toml`](mise.toml)): the `ocx` and `magpie` CLIs
  and macOS desktop apps (`OpenCodex.app`, `magpie.app`) from the personal
  Carry-maintained forks [`gkze/opencodex`](https://github.com/gkze/opencodex)
  and [`gkze/magpie`](https://github.com/gkze/magpie). Each CLI tracks the
  fork's latest `fork-v*` prerelease via mise; each ad-hoc signed desktop app
  is hash-pinned under `[bootstrap.packages]`.
- **OpenCode Dev** ([`mise.toml`](mise.toml)): the macOS desktop app from the
  personal fork [`gkze/opencode`](https://github.com/gkze/opencode), an ad-hoc
  signed build hash-pinned to a `fork-v*` prerelease, in place of upstream's
  app; the OpenCode CLI stays upstream's, from
  [`packages/coding-agents`](../../packages/coding-agents). It updates itself
  from the fork's releases. Its background server starts at login from the
  `opencode-server` LaunchAgent and listens on fixed port `4096`, merged into
  `~/.config/opencode/service.json` without overwriting each machine's
  password or remote route. See
  [the decision](../../docs/decisions.md#fork-desktop-app-upstream-cli-for-opencode-2026-12-18).
- **Monocode Native** ([`mise.toml`](mise.toml)): the macOS desktop app from
  the personal fork [`gkze/monocode`](https://github.com/gkze/monocode), an
  ad-hoc signed build hash-pinned to a `fork-v*` prerelease. It replaces
  upstream's app, which shares its bundle ID; see
  [the decision](../../docs/decisions.md#monocode-from-a-personal-fork-2026-12-18).
- **Fonts:** Berkeley Mono, licensed and kept outside git;
  [`fonts/berkeley-mono.toml`](fonts/berkeley-mono.toml) records each file's SHA-256.
  [Zed settings](files/zed/settings.json) use Symbols Nerd Font Mono for
  missing icons in buffers and terminals. [Bootstrap](mise.toml) installs
  the [symbols-only cask](https://formulae.brew.sh/cask/font-symbols-only-nerd-font).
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

- **Keychain items** — Seed `baseten-api-key`, `deepseek-api-key`,
  `particle-api-key` and `rclone-config` in the login Keychain with
  `security add-generic-password -s <name> -a "$USER" -w`.
  Enter each value at the prompt. Baseten uses the 1Password item
  `op://Employee/baseten-api-key/credential`. Seed it and the
  [DeepSeek](https://api-docs.deepseek.com/) and [Particle](https://particle.ai)
  keys only on Macs that use those services.
  Use the rclone config password for the last item.

- **Autobrain's password:** [`packages/autobrain`](../../packages/autobrain) needs a random
  one that nobody has to know. Generate it straight into the Keychain:

  ```sh
  security add-generic-password -s autobrain-antfly -a "$USER" \
    -w "$(openssl rand -hex 24)"
  ```

## Making your own

Copy this directory to `apps/user-<you>`, replace its contents with your own,
and link it as `conf.d/user` in your device. Nothing in `packages/` needs to
change.

## Skills deployment

The [Executor](https://executor.sh) app [`universe-skills`](executor-app/index.ts)
serves the committed [skills catalog](../../packages/skills/files/skills) in
the personal organization. On a signed [GitHub](https://github.com) push
that may change skills on `main`, it resolves the current branch tip and
caches the commit for five minutes. This limits stale reads after a missed
delivery. Without a cached commit the framework follows `main` with its own
five-minute catalog cache.

Link a fine-grained token scoped to `gkze/universe` with Contents (read) and
Webhooks (read and write). Linking registers the webhook. Redeploy only
when the app changes. Match the [framework pin](executor-app/package.json)
to `executor apps framework`. Run `mise run lint` and
`bun test ./apps/user-gkze/executor-app` at the repository root before
deploying. The [hook](../../.config/hk.pkl) checks the app with
[tsrs](https://github.com/oxc-project/tsrs). Commit and deploy the app
directory with the `executor apps` CLI or Executor's `appManagement.commit`
and `appManagement.deploy` operations.

## Account maintenance

The account holder handles these steps. Check current settings first.

- Print the [1Password](https://1password.com) Emergency Kit without the
  account password. Store it with the sealed passphrase copy. Verify the
  paper copy before removing PDFs from Downloads and synced folders.
- Enable multifactor authentication for [Infisical](https://infisical.com).
  Prefer a security key if supported. Keep recovery codes on paper.
  Run `infisical login` and confirm that `infisical vault` reports `auto`.
- Move the public certificate out of iCloud Drive. Retain the older
  [GitHub](https://github.com) GPG and SSH keys while the old OpenPGP key
  remains active.
