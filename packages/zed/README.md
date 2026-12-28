# zed

The [Zed](https://zed.dev) editor (macOS): Zed Nightly and its CLI.

## What it provides

- **Zed Nightly**, as `zed:nightly`, in `~/Applications`, installed by the
  `zed` package-manager plugin from [mise-zed](../mise-zed), which a device
  links alongside this package.
- **`~/.local/bin/zed`**, a link to the CLI inside the app.
- **A pre-dotfiles hook** that installs Zed then rather than after tools, where
  [mise](https://mise.jdx.dev) puts plugin packages: the CLI link and a user's Dock both need the app
  to exist.

Zed's settings are a user app's choice (`files/zed/settings.json` in
`apps/user-<name>`). See [gotchas.md](../../docs/gotchas.md#zed).
