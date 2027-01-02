# Appearance

One switch for every tool's light/dark theme (currently
[Catppuccin](https://catppuccin.com) Latte in light mode, Frappé in dark).
Packages deploy per-appearance files into
`~/.local/state/appearance/light` and `~/.local/state/appearance/dark` and
expose standard XDG paths (`~/.config/starship.toml`, `~/.config/bat/config`,
etc.) through `~/.local/state/appearance/current`, which this package points
at the active mode for the macOS appearance.

## What it provides

- **The `catppuccin-flavor` Meerkat rule**
  ([`files/meerkat/rules/catppuccin-flavor.ts`](files/meerkat/rules/catppuccin-flavor.ts)):
  subscribes to `appearance.theme` via [`packages/meerkat`](../meerkat) and, at
  login and on every light/dark transition (including Auto appearance), runs
  [`src/Flavor.ts`](src/Flavor.ts) (`universe appearance flavor`), which
  relinks `current` in one atomic step and updates the theme key in
  `$CODEX_HOME/config.toml` (validated against the pre-generated
  [`CodexConfigSchema.ts`](src/CodexConfigSchema.ts)),
  `$CLAUDE_CONFIG_DIR/settings.json`, and `$CLAUDE_CONFIG_DIR/.claude.json`
  (falling back to the legacy `~/.codex` and `~/.claude` locations) when
  present as regular files.
  It skips symlinks to preserve their targets and permissions.
  Before replacing either file, [Effected](https://github.com/spencerbeggs/effected)
  checks its contents again. It reports and skips conflicting edits. A writer
  that does not share a lock can still edit between the final read and rename.
- **[`src/EditorTheme.ts`](src/EditorTheme.ts)** (`universe appearance editor-theme`): installs the
  Catppuccin theme plugin/extension in DataGrip or Devin when its CLI is
  installed, skipping if already present and failing loudly on install errors.
- **[`src/Bridges.ts`](src/Bridges.ts)** links the standard XDG config paths
  for present tools to `<dir>/current/...`. Existing regular files, directories
  and symlinks pointing outside the appearance directory are left untouched,
  and managed links whose target is gone are pruned.
- **[`src/Ensure.ts`](src/Ensure.ts)** (`universe appearance ensure`): the
  bootstrap hook that initializes `current` (to `dark`) and the XDG bridges on
  devices without [Meerkat](../meerkat), preserving any existing selection.

## How it fits in

[starship](../starship) (`~/.config/starship.toml`), [shell](../shell)
(`~/.config/fzf/fzfrc`, `~/.config/atuin/config.toml`, and
`fast-syntax-highlighting` via `FAST_WORK_DIR`),
[cli-tools](../cli-tools) (`~/.config/bat/config`, `~/.config/eza/theme.yml`,
and `vivid` for `LS_COLORS`),
[git](../git) (`delta.gitconfig`),
device configs (`~/.config/pgcli/config`), and user apps (`opencode-cli.json`)
follow the active mode. Rex ([rex](../rex)), Neovim ([neovim](../neovim)),
[Pi](https://pi.dev) and [CodeGraff](https://codegraff.com) ([coding-agents](../coding-agents)), Yazi
([cli-tools](../cli-tools)), DataGrip ([macos-desktop](../macos-desktop)),
Xcode ([xcode](../xcode)), Zeron ([zeron](../zeron)), and Zed and Devin's user
settings pick their light and dark themes themselves.
