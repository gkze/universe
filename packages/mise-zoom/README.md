# mise-zoom

The `zoom` [mise](https://mise.jdx.dev) package-manager plugin: it installs
[Zoom](https://www.zoom.com/)'s macOS app from the app bundle inside Zoom's
installer package, verified, and registers Zoom's own updater. Nothing needs
root, and Zoom's installer never runs.

```toml
[bootstrap.packages]
"zoom:workplace" = "latest"
```

Packages are Zoom's macOS apps; `workplace` (Zoom Workplace, `zoom.us.app`)
is the only one so far, and [macos-desktop](../macos-desktop) declares it.
Linking this package into a device's `conf.d` declares the plugin, through
its [`mise.toml`](mise.toml)'s `[bootstrap.plugins]`; on a fresh machine the
plugin must also be linked by hand first (the repository's
[first run](../../README.md#first-run)).

## What installing does

Zoom ships its macOS apps only as installer packages. Run the way mise's
`brew-cask` manager runs a `.pkg` (as root, system-wide), Zoom's also adds a
root update helper. But the app bundle in its payload is complete, signed and
notarized on its own, so the plugin:

1. downloads the latest package from Zoom's download endpoint (which serves
   no older build and publishes no checksum);
2. has Gatekeeper confirm the package is notarized and signed by Zoom (Team
   ID `BJ4HAAB9B3`);
3. unpacks it with `pkgutil --expand-full`, which runs none of its scripts;
4. verifies the app inside: code signature, Team ID, notarization and bundle
   ID;
5. copies it into the app directory (`$MISE_BREW_CASK_OPT_APPDIR`, else
   `~/Applications`) through a staging path;
6. registers Zoom's background updater, as Zoom's installer would
   (`ZoomUpdater --async_install`): two LaunchAgents in
   `~/Library/LaunchAgents`, an hourly update check and a check at login.

A package counts as installed when its app is there and the updater is
registered. Whichever part is missing is added without touching the other, so
an app Zoom has updated is never replaced. The plugin's upgrade is a no-op:
Zoom updates itself.

Each install stages its own copy under the destination directory. A short
[Swift](https://www.swift.org/) command from Apple's [Command Line Tools](../../README.md#first-run)
uses `renamex_np` with `RENAME_EXCL` to publish the bundle atomically. Even
an empty directory at the destination blocks publication and stays intact.
[The publication helper](lib/publish.lua)
comes from [mise-zed](../mise-zed/lib/publish.lua).
The [hk configuration](../../.config/hk.pkl) keeps the copies identical.

## How it fits together

| Part                                                                   | Role                                                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`metadata.lua`](metadata.lua), [`mise.plugin.toml`](mise.plugin.toml) | The plugin's name, and the macOS programs its hooks run                                                                                                                                                                                                        |
| [`hooks/`](hooks)                                                      | mise's package-manager hooks: report what is installed, install, and a no-op upgrade                                                                                                                                                                           |
| [`lib/zoom.lua`](lib/zoom.lua)                                         | Packages as data, the download endpoint, verification, unpacking and the updater                                                                                                                                                                               |
| [`tests/`](tests)                                                      | [LuaUnit](https://github.com/bluebird75/luaunit) tests ([hk](https://hk.jdx.dev)'s `lua-test` step); the [EmmyLua](https://github.com/EmmyLuaLs/emmylua-analyzer-rust) types for mise's package-manager API are [`packages/mise-zed/types`](../mise-zed/types) |

The reasoning is in [decisions.md](../../docs/decisions.md#apps-and-packaging), and the
surprises, with how to remove Zoom again, in
[gotchas.md](../../docs/gotchas.md#zoom).
