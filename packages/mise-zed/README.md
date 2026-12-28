# mise-zed

The `zed` [mise](https://mise.jdx.dev) package-manager plugin: it installs
[Zed](https://zed.dev)'s macOS app once, verified, and leaves updates to Zed.

```toml
[bootstrap.packages]
"zed:nightly" = "latest"
```

Packages are Zed's release channels: `zed:stable` (`Zed.app`), `zed:preview`
(`Zed Preview.app`) and `zed:nightly` (`Zed Nightly.app`).
[`packages/zed`](../zed) declares Nightly. Linking this package into a device's
`conf.d` declares the plugin, through its [`mise.toml`](mise.toml)'s
`[bootstrap.plugins]`; on a fresh machine the plugin must also be linked by
hand first (the repository's [first run](../../README.md#first-run)).

## What installing does

Zed's release feed serves only the latest build of each channel and publishes
no checksums, so the signatures are the trust. The plugin:

1. asks the feed for the channel's latest build, checking the response's
   `{ version, url }` shape and that the download is HTTPS;
2. downloads the disk image and mounts it read-only, accepting the Zed terms
   of service it carries (declaring a `zed:` package is that acceptance);
3. checks the app's code signature, Team ID (`MQ55VZLNZQ`), notarization and
   bundle ID;
4. copies it into `$MISE_BREW_CASK_OPT_APPDIR` (else `~/Applications`)
   through a staging path, so a failure never leaves a partial app.

A channel counts as installed when its app exists, whatever version Zed's own
updater has put there. It never replaces an existing app, and its upgrade is
a no-op.

Each install stages its own copy under the destination directory. A short
[Swift](https://www.swift.org/) command from Apple's [Command Line Tools](../../README.md#first-run)
uses `renamex_np` with `RENAME_EXCL` to publish the bundle atomically. Even
an empty directory at the destination blocks publication and stays intact.
[The publication helper](lib/publish.lua) supplies the standalone
[mise-zoom](../mise-zoom) and [mise-zeron](../mise-zeron) plugins.
The [hk configuration](../../.config/hk.pkl) keeps the copies identical.

## How it fits together

| Part                                                                   | Role                                                                                                                                         |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| [`metadata.lua`](metadata.lua), [`mise.plugin.toml`](mise.plugin.toml) | The plugin's name, and the macOS programs its hooks run                                                                                      |
| [`hooks/`](hooks)                                                      | mise's package-manager hooks: report what is installed, install, and a no-op upgrade                                                         |
| [`lib/zed.lua`](lib/zed.lua)                                           | Channels as data, the release feed and verification                                                                                          |
| [`tests/`](tests)                                                      | [LuaUnit](https://github.com/bluebird75/luaunit) tests ([hk](https://hk.jdx.dev)'s `lua-test` step)                                          |
| [`types/`](types)                                                      | [EmmyLua](https://github.com/EmmyLuaLs/emmylua-analyzer-rust) types for mise's package-manager API, which [mise-zoom](../mise-zoom) uses too |

The reasoning is in [decisions.md](../../docs/decisions.md#apps-and-packaging), and the
surprises in [gotchas.md](../../docs/gotchas.md#zed).
