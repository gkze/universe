# device-zeus

Zeus: a work MacBook Pro (M5 Max) on macOS 27, enrolled in Rippling
MDM, belonging to [user-gkze](../user-gkze). `mise-config/` becomes
`~/.config/mise`; [`mise-config/conf.d/`](mise-config/conf.d) composes that
user app and the packages it links.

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
  switching via [`packages/catppuccin`](../../packages/catppuccin).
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

Recheck the current bootstrap warnings before acting on this list. Preserve
user data and leave agent sessions alone when clearing caches.

- **Home directory.** Claude Code (`CLAUDE_CONFIG_DIR`), Codex (`CODEX_HOME`),
  Zeron (`ZERON_DATA_DIR`), Synara (`SYNARA_HOME`), Superego
  (`SUPEREGO_HOME`), Paradev (`PARADEV_HOME_DIR`), OpenCodex
  (`OPENCODEX_HOME`), Argent (`ARGENT_HOME_DIR`), Tangram
  (`TANGRAM_DIRECTORY`), omp (`OMP_AGENT_DIR`), PostgreSQL
  (`PGSERVICEFILE`, `PGPASSFILE`) and AWS config are under XDG; see the
  package/device environment files. If `.grok`, `.amp`, `.npm` or another
  legacy directory reappears, trace the writer before adding it to
  `home_allow_device` or `home_allow_coding_agents`.
- **Startup files.** The top-level `.bashrc`, `.zlogin` and `.zshrc` are
  OpenCodex Desktop's installer-added PATH blocks; the shell config lives
  under `$ZDOTDIR` (`~/.config/zsh`). Remove leftovers and check whether the
  app re-adds them without `ZDOTDIR` in launchd.
- **App state.** `.capy`, `.devin-shared`, `.grokbot`, `.linear`,
  `.openagents`, `.opencodex-desktop`, `.orbit-pi`, `.paper`,
  `.super.engineering`, `.swiftpm`, `.typ0` and `.waku` hardcode state in
  `$HOME`; they are allowed in `mise-config/config.toml`'s `home_allow_device`
  with reasons. Recheck them for new env-var support before changing that list.
- **Local commands.** Check who installed `ardia`, `t3`, `up`, `browse` and
  `agy_acp_server.par` in `~/.local/bin`. Declare managed commands, document
  required exceptions and remove obsolete links.
- **[Tailscale](https://tailscale.com).** Confirm installation, approve the
  network extension if needed and verify connectivity.
