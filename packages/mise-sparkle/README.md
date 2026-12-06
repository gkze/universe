# mise-sparkle

The `sparkle` [mise](https://mise.jdx.dev) backend plugin: it installs macOS
apps from their [Sparkle](https://sparkle-project.org) appcasts, verified,
and makes mise their updater. Apps become ordinary tools, so `mise upgrade`,
`mise outdated`, `mise.lock` and the minimum release age all apply.

```toml
[tools."sparkle:example"]
version = "latest"
appcast = "https://example.com/appcast.xml"
team_id = "ABCDE12345"
```

Options: `appcast` (an HTTPS feed) and `team_id` are required, except for an
app with no Developer ID (see below); `app` (the
bundle's name in the archive), `bundle_id`, `ed_key` (the Sparkle public key
to trust), `channel`, `self_update = "true"` (leave the app's own updater on)
and `allow_downgrade = "true"` are optional. Linking this package into a
device's `conf.d` registers the plugin, through its
[`mise.toml`](mise.toml)'s `[plugins]`.

## Verification

The first install checks the code signature, notarization, Team ID, bundle
ID and that the bundle is the build the feed promised. Every install checks
the archive's EdDSA signature against the installed app's key (or `ed_key`),
as Sparkle does. That needs OpenSSL 3 (macOS's LibreSSL can't), declared in
[`metadata.lua`](metadata.lua) and provided by
[openpgp-card](../openpgp-card).

An app whose author has no Apple Developer ID is signed with a self-made
certificate, has no Team ID and can't be notarized. Such an app is declared
with `certificate` (the SHA-256 of that signing certificate, in hex) in place
of `team_id`, and must also pin `bundle_id` and `ed_key`, since nothing from
Apple vouches for it. Every install then checks the code signature, that
certificate, the bundle ID and the EdDSA signature; notarization is skipped.
Installing an app without `team_id` or `certificate` fails with the value to
add. Use it only for an app you have decided to trust; switch to `team_id`
once it is notarized.

## How it fits together

| Part                                             | Role                                                                                                                                                                  |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`metadata.lua`](metadata.lua)                   | The plugin's name, OpenSSL dependency and the macOS programs its hooks run                                                                                            |
| [`hooks/`](hooks)                                | mise's backend hooks: list versions, install, uninstall, exec environment                                                                                             |
| [`lib/appcast.lua`](lib/appcast.lua)             | Appcasts as data: parsing a feed into releases, naming and filtering them (pure)                                                                                      |
| [`lib/sparkle.lua`](lib/sparkle.lua)             | The I/O: options, fetching, verification, unpacking, placing the app, the install receipt                                                                             |
| [`lib/sparkle_trust.qnt`](lib/sparkle_trust.qnt) | [Quint](https://quint-lang.org) state-machine model of trust establishment, tampering, and upgrade invariants                                                         |
| [`lib/distilled/`](lib/distilled)                | [distilled-lua](https://github.com/dmmulroy/distilled-lua)'s XML parser and base64, vendored byte for byte ([hk](https://hk.jdx.dev)'s `distilled-vendor` step)       |
| [`types/`](types), [`tests/`](tests)             | [EmmyLua](https://github.com/EmmyLuaLs/emmylua-analyzer-rust) types for mise's API, and [LuaUnit](https://github.com/bluebird75/luaunit) tests (hk's `lua-test` step) |

The reasoning is in
[decisions.md](../../docs/decisions.md#sparkle-apps-a-mise-backend-plugin-mise-as-the-updater-2026-11-24),
and the surprises in [gotchas.md](../../docs/gotchas.md#mise).
