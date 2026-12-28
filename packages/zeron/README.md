# zeron

The [Zeron](https://zeron.sh) desktop app (macOS) and its CLI.

## What it provides

- **Zeron**, as `zeron:app`, in `~/Applications`, installed by the `zeron`
  package-manager plugin from [mise-zeron](../mise-zeron), which a device links
  alongside this package.
- **`~/.local/bin/zeron`**, a link to the engine binary inside the app.
- **Catppuccin Latte / Frappé theme** (`~/.zeron/theme-library.json` and
  `~/.zeron/theme-choice.json`): Zeron's built-in Catppuccin theme pairs Latte
  with Mocha, so this links a custom Latte (light) / Frappé (dark) theme family
  and selects both variants; Zeron follows macOS appearance automatically.
- **A pre-dotfiles hook** that installs Zeron then rather than after tools,
  where [mise](https://mise.jdx.dev) puts plugin packages: the CLI link needs
  the app to exist.

Zeron's own `~/.zeron/cli-shim` writes the same binary into a directory late on
`PATH`; the link here comes first, so the shell reaches the app directly while
the shim still serves tools that call it. Zeron's other runtime state
(settings, accounts and sessions) lives under `~/.zeron` and is no package's
business.

See [gotchas.md](../../docs/gotchas.md#zeron).
