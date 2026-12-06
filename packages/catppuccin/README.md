# catppuccin

One switch for every tool's [Catppuccin](https://catppuccin.com) flavor: Latte in light mode, Frappé in
dark. Packages deploy a file per flavor into `~/.config/catppuccin/latte`
and `~/.config/catppuccin/frappe` and read it through
`~/.config/catppuccin/current`, which this package points at the flavor for
the macOS appearance.

## What it provides

- **The `catppuccin-flavor` Meerkat rule**
  ([`files/meerkat/rules/catppuccin-flavor.ts`](files/meerkat/rules/catppuccin-flavor.ts)):
  subscribes to `appearance.theme` via [`packages/meerkat`](../meerkat) and, at
  login and on every light/dark transition (including Auto appearance), runs
  [`scripts/catppuccin-flavor.ts`](scripts/catppuccin-flavor.ts), which
  relinks `current` in one atomic step and updates the theme key in
  `~/.codex/config.toml` and `~/.claude.json` when present.
- **[`scripts/editor-theme.ts`](scripts/editor-theme.ts):** installs the
  Catppuccin theme plugin/extension in DataGrip or Devin when its CLI is
  installed, skipping if already present and failing loudly on install errors.

## How it fits in

[starship](../starship) (`starship.toml`), [shell](../shell) (fzf's `fzfrc`,
Atuin's `atuin/` and `fast-syntax-highlighting` via `FAST_WORK_DIR`),
[cli-tools](../cli-tools) (eza's `eza/theme.yml` and `vivid` for `LS_COLORS`),
[git](../git) (delta's `delta.gitconfig`),
device configs (`pgclirc`) and user apps (`opencode-cli.json`) follow the
active flavor. Rex ([rex](../rex)), Neovim ([neovim](../neovim)), bat and Yazi
([cli-tools](../cli-tools)), DataGrip ([macos-desktop](../macos-desktop)),
Xcode ([xcode](../xcode)), and Zed and Devin's user settings pick their light
and dark themes themselves.
