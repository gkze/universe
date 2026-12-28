# mise-zeron

The `zeron` [mise](https://mise.jdx.dev) package-manager plugin: it installs
the [Zeron](https://zeron.sh) desktop app once, verified, and leaves updates to
Zeron.

```toml
[bootstrap.packages]
"zeron:app" = "latest"
```

The package is Zeron's macOS app (`Zeron.app`, arm64 only). Linking this
package into a device's `conf.d` declares the plugin, through its
[`mise.toml`](mise.toml)'s `[bootstrap.plugins]`; on a fresh machine the plugin
must also be linked by hand first (the repository's
[first run](../../README.md#first-run)).

## What installing does

Zeron's updater reads a release manifest, and so does this plugin: the latest
release's `manifest.json` names the version and the SHA-256 of every asset.
The plugin:

1. asks the manifest for the latest release and the
   `zeron-<version>-macos-arm64-app.tar.gz` asset;
2. downloads the archive and checks it against the manifest's SHA-256;
3. unpacks it and verifies the app: code signature, Team ID (`5XY3M483YQ`),
   notarization and bundle ID (`sh.zeron.app`), plus the version the manifest
   promised;
4. copies it into `$MISE_BREW_CASK_OPT_APPDIR` (else `~/Applications`)
   through a staging path, so a failure never leaves a partial app.

A package counts as installed when the app exists, whatever version Zeron's own
updater has put there. It never replaces an existing app, and its upgrade is a
no-op.

Each install stages its own copy under the destination directory and renames
it to the exact bundle path. If another installer puts an app there first,
publication fails and leaves that app intact.
[The publication helper](lib/publish.lua)
comes from [mise-zed](../mise-zed/lib/publish.lua).
The [hk configuration](../../.config/hk.pkl) keeps the copies identical.

## How it fits together

| Part                                                                   | Role                                                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`metadata.lua`](metadata.lua), [`mise.plugin.toml`](mise.plugin.toml) | The plugin's name, and the macOS programs its hooks run                                                                                                                                                                                                        |
| [`hooks/`](hooks)                                                      | mise's package-manager hooks: report what is installed, install, and a no-op upgrade                                                                                                                                                                           |
| [`lib/zeron.lua`](lib/zeron.lua)                                       | The manifest as data, the release asset, and bundle verification                                                                                                                                                                                               |
| [`tests/`](tests)                                                      | [LuaUnit](https://github.com/bluebird75/luaunit) tests ([hk](https://hk.jdx.dev)'s `lua-test` step); the [EmmyLua](https://github.com/EmmyLuaLs/emmylua-analyzer-rust) types for mise's package-manager API are [`packages/mise-zed/types`](../mise-zed/types) |

The reasoning is in [decisions.md](../../docs/decisions.md#apps-and-packaging),
and the surprises in [gotchas.md](../../docs/gotchas.md#zeron).
