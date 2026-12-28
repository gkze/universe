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

A fresh install without a pinned key uses the verified bundle's
`SUPublicEDKey`. A missing key or archive signature stops installation before
the app enters the destination directory.

Before placement, the plugin reconstructs the [release version](lib/appcast.lua)
from the signed bundle's build and short version. It rejects a mismatch with
the feed, including a missing short version when the feed specifies a
distinct one. A missing short version and one equal to the build both
represent a build-only release.

[Feed selection](lib/appcast.lua) and replacement compare builds first.
For equal builds, a distinct short version ranks above a build-only release.
Two distinct short versions use the same dotted comparison as builds, so
`1.10` follows `1.9`.

If the installed release is newer, the plugin verifies its signature, signer,
bundle ID and, for Developer ID apps, notarization. It then skips the
downgrade and leaves the app and updater preferences alone. An explicit
`allow_downgrade = "true"` permits replacement.

mise tracks the requested version as satisfied. On a skip, the plugin
records `skipped_version` and `installed_build` in `sparkle.json`. This record
grants no uninstall rights. A later eligible release at or above the
installed release follows the normal install path.

Install and uninstall take an exclusive per-app directory in the destination.
After acquiring the lock, the installer rechecks the trusted key before
replacing or keeping an existing app. It holds the lock through the skip
receipt or the updater preference changes after a successful receipt commit.
If a rollback fails or a process stops mid-swap, the hidden
`.AppName.app.install` directory blocks further installs and uninstalls.
Inspect the receipt and both bundles. Recover `previous.app` if the new
install did not commit, then clear the directory before retrying.
Uninstall accepts only a direct child of the configured app directory.

The installer keeps the previous app until it publishes the receipt by
rename. A receipt write, close or rename failure withdraws the incoming app
and restores the previous one. Once the receipt commits, updater and
cleanup failures produce warnings so mise keeps the receipt. For a cleanup
warning, verify the committed app before clearing the transaction directory
and any leftover backup. For an updater warning, force a reinstall with
`mise install --force sparkle:<name>@<version>` to retry the preference writes.

[The atomic writer](lib/atomic_file.lua) comes from
[mise-apple-sdk](../mise-apple-sdk/lib/atomic_file.lua). The
[hk configuration](../../.config/hk.pkl) keeps the two copies identical.

New receipts record the published bundle's CodeDirectory hash (`CDHash`).
On uninstall, [the receipt reader](lib/sparkle.lua) checks ownership again
under the destination lock. A missing receipt leaves the app alone.
An unreadable or malformed receipt stops the uninstall with an error.

Removal and updater preference cleanup require the same bundle ID, build
and [release version](lib/appcast.lua). For new receipts, the signature must
still verify and the hash must match, even when the release has only a
build number. Older receipts lack that hash and require a distinct short
version. Reinstalling a build-only release creates a new receipt that
supports removal.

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
