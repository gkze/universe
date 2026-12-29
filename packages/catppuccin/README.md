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
  [`src/Flavor.ts`](src/Flavor.ts) (`universe catppuccin flavor`), which
  relinks `current` in one atomic step and updates the theme key in
  `$CODEX_HOME/config.toml`, `$CLAUDE_CONFIG_DIR/settings.json`, and
  `$CLAUDE_CONFIG_DIR/.claude.json` (falling back to the legacy `~/.codex` and
  `~/.claude` locations) when present as regular files.
  It skips symlinks to preserve their targets and permissions.
  Before replacing either file, [Effected](https://github.com/spencerbeggs/effected)
  checks its contents again. It reports and skips conflicting edits. A writer
  that does not share a lock can still edit between the final read and rename.
- **[`src/EditorTheme.ts`](src/EditorTheme.ts)** (`universe catppuccin editor-theme`): installs the
  Catppuccin theme plugin/extension in DataGrip or Devin when its CLI is
  installed, skipping if already present and failing loudly on install errors.

## How it fits in

[starship](../starship) (`starship.toml`), [shell](../shell) (fzf's `fzfrc`,
Atuin's `atuin/` and `fast-syntax-highlighting` via `FAST_WORK_DIR`),
[cli-tools](../cli-tools) (bat's `bat.conf`, eza's `eza/theme.yml` and
`vivid` for `LS_COLORS`),
[git](../git) (delta's `delta.gitconfig`),
device configs (`pgclirc`) and user apps (`opencode-cli.json`) follow the
active flavor. Rex ([rex](../rex)), Neovim ([neovim](../neovim)),
[Pi](https://pi.dev) and [CodeGraff](https://codegraff.com) ([coding-agents](../coding-agents)), Yazi
([cli-tools](../cli-tools)), DataGrip ([macos-desktop](../macos-desktop)),
Xcode ([xcode](../xcode)), Zeron ([zeron](../zeron)), and Zed and Devin's user
settings pick their light and dark themes themselves.
