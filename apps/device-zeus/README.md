# device-zeus

Zeus, [Argus](../device-argus) and [Rocinante](../device-rocinante) share
one [workstation profile](mise-config), including its lockfile and
[package selection](mise-config/conf.d) for [user-gkze](../user-gkze).
Zeus is the MDM-enrolled work Mac. The shared profile excludes the apps
its administrator manages.

Link each device's `mise-config` to `~/.config/mise`. Before bootstrap,
check that the computer name, hostname and Bonjour name agree. The
[configuration](mise-config/config.toml) uses the local Bonjour name for
the [desktop hook](../../packages/macos-desktop). Check the
[Build volume](../../packages/build-volume) before redirecting tools.
Keep credentials, signing keys, Git profile overrides and application
histories on each Mac.

## Reapply a peer's profile

Run [mise remote bootstrap](https://mise.jdx.dev/bootstrap/remote.html)
from your home directory with a primary or spare
[5C YubiKey](../user-gkze/identity/README.md#key-inventory) connected to the sending
Mac. For example, on Zeus, inspect both peers and preview Argus before applying.

```sh
mise bootstrap remote status --jobs 1 --tag from-zeus
mise bootstrap remote argus --dry-run
mise bootstrap remote argus
```

Use `--tag from-argus`, `--tag from-rocinante` or `--tag from-zeus` to select
the other two Macs. The [inventory](../user-gkze/fleet/mise.toml) includes
the sender in `--all`. Use `--ask-sudo-password` only when the reviewed
changes require it.

These commands use the profile already installed on each target, including
local overrides. Update the target to a verified signed revision separately
and check for local edits before applying. Remote bootstrap does not verify
commits. Avoid `--host`, `--source` and `--adopt` here because they can
bypass the inventory or change what gets sent.

Each Mac keeps its verified public host keys and card public key in a
machine-local `~/.config/mise/conf.d/fleet-trust.local.toml` fragment.
Its two inline dotfiles populate `~/.local/share/universe/fleet/` with
`known_hosts` and `card.pub`. Check host fingerprints independently before
enrollment or rotation. Authorize the card separately on each destination.
Zeus restricts the fleet login to the two peers' [Tailscale](https://tailscale.com) addresses.
If SSH reports an invalid format for `card.pub`, check `ssh-add -l` on the
sender. The agent must offer the matching identity to sign.

## What it has

Exact package, tool, and app inventories live in
[`mise-config/conf.d/`](mise-config/conf.d) and each package's `mise.toml`.
Summary by area:

- **Apps:**
  - User-level (`~/Applications`): desktop and agent apps via `brew-cask:`,
    hash-pinned `macos-app:` DMGs/zips, `sparkle:` appcasts (Town,
    [1git](https://git.1bye.dev), [Clearly](https://clearly.md),
    [Nimbus](https://github.com/Dearonski/Nimbus)), `zed:nightly`
    ([`packages/mise-zed`](../../packages/mise-zed)), `zeron:app`
    ([`packages/mise-zeron`](../../packages/mise-zeron)), and `zoom:workplace`
    ([`packages/mise-zoom`](../../packages/mise-zoom)).
  - System-level (`/Applications`): [1Password](https://1password.com) and
    [Tailscale](https://tailscale.com) (required by their system extensions),
    plus Amphetamine and Xcode from the App Store (with Xcode CLI tools and the
    iOS platform).
  - MDM-owned apps are listed in [`mise-config/config.toml`](mise-config/config.toml) and never declared
    here.
- **Dock & personal tuning:** Managed by [`apps/user-gkze`](../user-gkze)
  (pinned apps, tile size, trackpad speed, Berkeley Mono font, Zed/Devin
  settings).
- **macOS settings:** Dock auto-hide and minimize-to-application, Finder path
  bar, keyboard repeat and full keyboard navigation, Caps Lock remapped to
  Escape, Control-scroll zoom, native window tiling disabled, tap-to-click, and
  `pmset` power management ([`packages/macos-desktop`](../../packages/macos-desktop)).
- **LaunchAgents (`dev.mise.<name>`):** `xdg-env`, `path-env`,
  `capslock-escape`, and `openpgp-card-ssh-agent` (plus `meerkatd` registered
  via `SMAppService` by [`packages/meerkat`](../../packages/meerkat), which runs
  the `catppuccin-flavor`, `flashspace-power`, and `betterdisplay-external`
  rules).
- **Shell & themes:** Zsh with
  [XDG](https://specifications.freedesktop.org/basedir-spec/latest/) layout,
  [Sheldon](https://sheldon.cli.rs) plugins, [fzf](https://github.com/junegunn/fzf),
  [Atuin](https://atuin.sh) (local only), [Starship](https://starship.rs)
  prompt, and automatic [Catppuccin](https://catppuccin.com) Latte/Frappé
  switching via [`packages/appearance`](../../packages/appearance).
- **Editors:** [Zed](https://zed.dev) Nightly
  ([`packages/zed`](../../packages/zed),
  [`packages/zed-blood`](../../packages/zed-blood),
  [`packages/zed-efm`](../../packages/zed-efm)) and [Neovim](https://neovim.io)
  ([`packages/neovim`](../../packages/neovim)).
- **Languages & runtimes:** [Bun](https://bun.sh) canary with
  [Effect](https://effect.website), Python, [uv](https://docs.astral.sh/uv/),
  [Rust](https://www.rust-lang.org) (stable and nightly), Perl, Ruby, and Tcl
  ([`packages/runtimes`](../../packages/runtimes)).
- **Identity:** Three YubiKeys (with `card-order` preference) plus Mac Secure
  Enclave Touch ID signing fallback from [user-gkze](../user-gkze/identity).

## Device-wide settings

[`mise-config/config.toml`](mise-config/config.toml) holds the settings [mise](https://mise.jdx.dev) only reads globally:
paranoid mode, trusted config paths, the 24-hour minimum release age and its
exceptions, the GitHub token command, Rust's XDG homes and source-only cargo
builds.

## First run

Follow the repository's [first run](../../README.md#first-run). Before
`mise bootstrap`:

- **Let MDM finish.** The Dock pins Claude, Slack and Linear, which
  Rippling installs during enrollment, and mise refuses a Dock that names a
  missing app (macOS defaults would fail).
- **Give the terminal Full Disk Access** (System Settings > Privacy &
  Security; Terminal on a fresh Mac). [macos-desktop](../../packages/macos-desktop) sets Control-scroll zoom,
  an accessibility preference macOS lets only such an app write; without the
  access, macOS defaults fails and bootstrap stops there (see
  [gotchas.md](../../docs/gotchas.md#macos)).
- **App Store apps need one install by hand.** The first bootstrap skips
  them, since mas arrives with the tools, and mise can't install them with
  mas 7 (see [gotchas.md](../../docs/gotchas.md#mise)). Before bootstrapping
  again, run `sudo "$(mise which mas)" get 937984704 497799835`.
- **If `sparkle:town` fails with "no longer lists version",** Town shipped a
  newer build than [`mise.lock`](mise-config/mise.lock) records; run `mise upgrade sparkle:town`, then
  bootstrap again (see [gotchas.md](../../docs/gotchas.md#mise)).

See [architecture.md](../../docs/architecture.md) for how bootstrap
applies all of this.

## Maintenance

For an existing installation, run `mise bootstrap --dry-run` from a fresh
login shell in your home directory. Verify `MISE_BREW_CASK_OPT_APPDIR` points
to `~/Applications` before installing apps. An older shell can install them
in `/Applications` and move an existing managed copy there.

Keep machine-specific exceptions in the device's untracked
`mise-config/config.local.toml`. For a verified app that another installer
maintains, use `"manager:package" = { skip = true }` under
`[bootstrap.packages]`. Remove that entry before handing ownership to mise.
Keep the shared Dock order for the apps available on that Mac. Use the
[installed Meerkat option](../../packages/meerkat/README.md#what-it-provides) on
machines that run a separately signed build.

Recheck the current bootstrap warnings before acting on this list. Preserve
user data and leave agent sessions alone when clearing caches.

- **Home directory.** Check the [device environment](mise-config/files/environment.d/70-device-apps.conf),
  [user environment](../user-gkze/files/environment.d/60-user.conf),
  [coding agents](../../packages/coding-agents) and [Zeron](../../packages/zeron)
  for data and config paths. These settings do not migrate existing data.
  If `.grok`, `.npm` or another legacy directory reappears, trace the writer
  before adding an exception.
- **Startup files.** The top-level `.bashrc`, `.zlogin` and `.zshrc` are
  OpenCodex Desktop's installer-added PATH blocks; the shell config lives
  under `$ZDOTDIR` (`~/.config/zsh`). Remove leftovers and check whether the
  app re-adds them without `ZDOTDIR` in launchd.
- **App state.** Check [`home_allow_device`](mise-config/config.toml) for
  hardcoded paths and their reasons. For example, Amp still stores OAuth
  client registrations in `~/.amp/oauth`. Recheck support for changing the
  path before removing an exception.
- **Local commands.** Check who installed `ardia`, `t3`, `up`, `browse` and
  `agy_acp_server.par` in `~/.local/bin`. Declare managed commands, document
  required exceptions and remove obsolete links.
- **[Tailscale](https://tailscale.com).** Confirm installation, approve the
  network extension if needed and verify connectivity.
