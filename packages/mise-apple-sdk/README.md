# mise-apple-sdk

The `apple-sdk` [mise](https://mise.jdx.dev) backend plugin: it provisions
pinned Apple macOS SDKs (`MacOSX*.sdk`) directly from Apple's public Software
Update catalog (`swscan.apple.com`) without `sudo` and without depending on the
host's `/Library/Developer/CommandLineTools` or `/Applications/Xcode.app`.

```toml
[tools]
"apple-sdk:macos" = "27.2"
```

Optional tool options:

- `catalog`: HTTPS override for Apple's Software Update catalog URL (defaults to
  Apple's public merged catalog covering macOS 12 through 27).
- `include_beta`: `"true"` or `"false"` (default `"false"`); includes beta
  Command Line Tools releases when enabled.
- `sha256`: optional pinned lowercase SHA-256 hex digest of the downloaded
  `.pkg`, verified in addition to Apple's cryptographic signature.

Linking this package into a device's `conf.d` registers the plugin through its
[`mise.toml`](mise.toml)'s `[plugins]` table.

## What installing does

1. Queries Apple's public Software Update catalog (`swscan.apple.com`) and each
   Command Line Tools for Xcode product's `.English.dist` metadata, exposing
   exact versions (such as `27.2`) dated by `PostDate` so mise's
   `minimum_release_age` applies.
2. Downloads `CLTools_macOSNMOS_SDK.pkg` (falling back to a full
   `CLTools_macOS_SDK.pkg` where present) for the requested version.
3. Verifies the package before extraction:
   - byte size matches the catalog's advertised `Size`;
   - optional `sha256` option matches `shasum -a 256`;
   - `pkgutil --check-signature` confirms `Status: signed Apple Software` and a
     certificate chain of `Software Update` ->
     `Apple Software Update Certification Authority` -> `Apple Root CA` with the
     pinned Apple Root CA SHA-256 fingerprint.
4. Unpacks the flat package without `sudo` and without running installer scripts
   (`pkgutil --expand-full`), copies `MacOSX*.sdk` into `$MISE_TOOL_INSTALL_PATH`
   with `ditto`, links `MacOSX.sdk` to it, and writes an `apple-sdk.json`
   receipt recording the product ID, package version, SHA-256, and SDK version.
5. Exports `SDKROOT` pointing at the installed `MacOSX*.sdk` directory via
   `BackendExecEnv`.

## Environment and remaining Xcode boundary

`BackendExecEnv` exports `SDKROOT` only and intentionally leaves `DEVELOPER_DIR`
unset:

- `SDKROOT` from `mise-apple-sdk` paired with mise's `swift` toolchain and
  `clang`/`cargo` makes CLI, daemon, and library Swift, Rust, and C builds fully
  independent of `/Library/Developer/CommandLineTools` and
  `/Applications/Xcode.app`.
- Leaving `DEVELOPER_DIR` unset avoids breaking `xcrun` lookups for tools that
  only ship inside full Xcode.
- **Remaining boundary:** `actool` and `ibtoold` (required to compile
  `.xcassets` / `.icon` bundles in GUI apps such as
  [meerkat](../meerkat)'s `MeerkatApp`) still only ship inside full `Xcode.app`
  ([xcode](../xcode)).

## How it fits together

| Part                                     | Role                                                                                                                                                               |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`metadata.lua`](metadata.lua)           | The plugin's name and the macOS system binaries its hooks invoke                                                                                                   |
| [`hooks/`](hooks)                        | mise's backend hooks: list versions, install, and exec environment (`SDKROOT`)                                                                                     |
| [`lib/catalog.lua`](lib/catalog.lua)     | Pure Software Update XML plist scanner, `.dist` metadata parser, version sorting, beta filtering, and deduplication                                                |
| [`lib/apple_sdk.lua`](lib/apple_sdk.lua) | I/O: options, catalog fetch, download, size/SHA-256/`pkgutil` signature verification, unprivileged extraction, receipt, and `SDKROOT` resolution                   |
| [`tests/`](tests)                        | [LuaUnit](https://github.com/bluebird75/luaunit) tests ([hk](https://hk.jdx.dev)'s `lua-test` step and [Tangram](https://www.tangram.dev) sandboxed `test` target) |

The reasoning is in
[decisions.md](../../docs/decisions.md#macos-sdks-a-mise-backend-plugin-from-apples-software-update-catalog-2026-12-06),
and the layout in [architecture.md](../../docs/architecture.md).
