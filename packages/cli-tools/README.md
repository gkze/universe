# cli-tools

Modern command-line utilities: search, listing, viewing, structural rewrite,
JSON, a file manager and a one-shot upgrader.

## What it provides

- **Tools:** modern CLI utilities for search, listing, viewing, disk usage
  ([`dust`](https://github.com/bootandy/dust)), structural rewrite, JSON, file management, cloud sync, and updates
  — including [`conda:eza`](https://eza.rocks) (maintained fork of exa),
  [Blood](https://blood-lang.org) utilities via
  [Anomaly Releases](https://anoma.ly/release/) and
  [gcloud](https://cloud.google.com/sdk/gcloud) via `vfox:jdx/vfox-gcloud`.
  See [the tool declarations](mise.toml) for the full list. Blood's stable
  URLs move with each release. Once an archive changes, a fresh install
  fails its checksum check until the corresponding lock entry is refreshed.
- **eza's man pages**, which [conda-forge](https://conda-forge.org)'s package leaves out: the separate
  man archive from eza's releases, installed as
  [`github:eza-community/eza`](https://github.com/eza-community/eza). [shell](../shell)'s man-page generator
  links them for the `eza` command.
- **[Topgrade](https://github.com/topgrade-rs/topgrade)'s config**
  ([`files/topgrade.toml`](files/topgrade.toml)), which skips steps that would
  upgrade tools [mise](https://mise.jdx.dev) owns or aren't used here.
- **[ov](https://github.com/noborus/ov)'s config**
  ([`files/ov/config.yaml`](files/ov/config.yaml)), enabling `QuitSmall`,
  smart-case search, and mouse scrolling for the default pager.
- **[Catppuccin](https://catppuccin.com) themes** for [Yazi](https://yazi-rs.github.io) and eza: Yazi's
  [`files/yazi/theme.toml`](files/yazi/theme.toml) selects Latte in light mode
  and Frappé in dark from [`yazi-rs/flavors`](https://github.com/yazi-rs/flavors), and eza's `theme.yml` files from
  [`catppuccin/eza`](https://github.com/catppuccin/eza) land in
  `~/.local/state/appearance/{light,dark}/eza/theme.yml`, which
  [appearance](../appearance) links at `~/.config/eza/theme.yml`.
- **Environment** ([`files/environment.d/20-cli-tools.conf`](files/environment.d/20-cli-tools.conf)):
  Topgrade's self-updater off, so mise stays its updater; `ov` as the default
  terminal pager (`PAGER`); [bat](https://github.com/sharkdp/bat) as the man
  page viewer (`MANPAGER`), highlighting pages with its man syntax after
  `col -bx` strips mandoc's overstriking. Bat reads its config through
  `~/.config/bat/config`, bridged to `~/.local/state/appearance/current/bat.conf`
  by [appearance](../appearance). The two [inline configs](mise.toml) select
  its built-in Latte and Frappé themes.
- **Zsh completions** for the tools zsh doesn't ship, in
  [`completions.toml`](completions.toml).

GNU replacements for the OS's own userland live in
[gnu-userland](../gnu-userland).
