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

Zeron's own `$ZERON_DATA_DIR/cli-shim` writes the same binary into a directory
late on `PATH`; the link here comes first, so the shell reaches the app
directly while the shim still serves tools that call it. Zeron's other runtime
state (settings, accounts and sessions) lives under `$ZERON_DATA_DIR` (set to
`$XDG_DATA_HOME/zeron` in `files/environment.d/20-zeron.conf`) and is no
package's business.

See [gotchas.md](../../docs/gotchas.md#zeron).
