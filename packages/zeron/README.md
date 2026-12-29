# zeron

The [Zeron](https://zeron.sh) desktop app (macOS) and its CLI.

## What it provides

- **Zeron**, as `zeron:app`, in `~/Applications`, installed by the `zeron`
  package-manager plugin from [mise-zeron](../mise-zeron), which a device links
  alongside this package.
- **`~/.local/bin/zeron`**, a link to the engine binary inside the app.
- **Catppuccin Latte / Frappé theme** (`$ZERON_DATA_DIR/theme-library.json` and
  `$ZERON_DATA_DIR/theme-choice.json`, under `$XDG_DATA_HOME/zeron`): Zeron's
  built-in Catppuccin theme pairs Latte with Mocha, so this links a custom
  Latte (light) / Frappé (dark) theme family and selects both variants;
  Zeron follows macOS appearance automatically.
- **A pre-dotfiles hook** that installs Zeron then rather than after tools,
  where [mise](https://mise.jdx.dev) puts plugin packages: the CLI link needs
  the app to exist.

Zeron writes a shim under `$ZERON_DATA_DIR/cli-shim` late on `PATH`. The link
here comes first, so the shell reaches the app directly. The
[session environment](files/environment.d/20-zeron.conf) sets `ZERON_DATA_DIR`
to `$XDG_DATA_HOME/zeron`. The app owns its settings, accounts and sessions.

See [gotchas.md](../../docs/gotchas.md#zeron).
