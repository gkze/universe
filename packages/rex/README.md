# rex

The [Rex terminal](https://www.superlogical.com/rex/docs) on macOS, its CLI,
[Lua](https://www.lua.org) bindings and [Catppuccin](https://catppuccin.com)
themes.

## Terminal controls

In the [Lua configuration](files/rex/init.lua), Shift+Cmd+R rotates the active
tab's two tiled panes between side by side and stacked. It keeps their order,
split ratio and focus. Other layouts stay unchanged. Shift+Cmd+= and Shift+Cmd+-
adjust the default font size across panes. Shift+Cmd+0 resets it. Cmd+= and
Cmd+- still zoom one pane.

## What it provides

- [mise-sparkle](../mise-sparkle) installs Rex.app in `~/Applications` from
  the snapshot feed before dotfiles link the bundled CLI to `~/.local/bin/rex`.
  The [configuration](mise.toml) pins the signing key, team and bundle ID.
  Refresh the device lock with `mise lock --global sparkle:rex`. If Rex.app
  is already newer, [the plugin keeps it](../../docs/gotchas.md#rex).
- [The configuration](files/rex/init.lua) reloads on a running server after
  dotfiles apply. The terminal font belongs to the user app.
- [The theme hook](src/Themes.ts) selects Catppuccin Latte and Frappé,
  importing the pinned [Ghostty](https://github.com/catppuccin/ghostty)
  palettes on demand. It needs Remote Control, enabled here. It honors
  `REX_SERVER` or asks the CLI for the running server without starting one.
  If the running server and SDK have no common API revision, the hook warns
  and keeps the current themes. Run bootstrap again after updating Rex.

## API updates

The [Server API](https://www.superlogical.com/rex/docs/automate/server-api)
exposes JSON at `/api/help` and agent documentation at `/llms.txt`. Inspect
methods with `rex --autostart=false api list --json` or
`rex --autostart=false api describe client.perform --json`.

The SDK source is selected by the [workspace override](../../package.json). The [Bun](https://bun.sh) [patch](rex-sdk.patch)
updates the handshake and generated wire codecs. It leaves high-level SDK
methods and the Pi integration at the pinned commit. Universe uses only
`client.list` and `client.perform`. To reproduce the patch from the
pinned checkout, save the API list as `schema/rex-api.json` and the result of
`rex --autostart=false api call block_creator.list` as
`schema/rex-block-creators.json` with local host IDs removed. Run the
fork's generator, set `REX_API_REVISION` to the reported server revision and
run `git diff -U0 --full-index -- src/generated src/rex-config.ts`. Keep the
patch local until the fork includes the refresh. Reinstall with
`bun install --frozen-lockfile` and test the connection and theme actions.

## Lua bindings

[EmmyLua](https://github.com/EmmyLuaLs/emmylua-analyzer-rust) reads the
[generated declaration](types/rex.lua). [Selene](https://kampfkarren.github.io/selene/)
checks the [call shape](../../.config/selene/rex.yml). Rex loads only the
configuration. From this package, run the [generator](src/Types.ts)
without arguments to check the [pinned schema](types/font.schema.json)
offline, or compare it with a connected app by ID or label.

```sh
bun src/Bin.ts types
bun src/Bin.ts types --client CLIENT
```

To refresh the pin, use [jq](https://jqlang.org/) on the client action list.
Review the schema before regenerating the declaration.

```sh
rex --autostart=false -C CLIENT actions --json | jq '
  .actions[] | select(.name == "client.setting.terminal.typography.size")
  | .args + {title: .name, "$schema": "https://json-schema.org/draft/2020-12/schema",
      description: (.description | rtrimstr(".")), examples: [{increase: 2}]}
  | .properties[].description |= rtrimstr(".")
' > types/font.schema.json
bun src/Bin.ts types --write --client CLIENT
```
