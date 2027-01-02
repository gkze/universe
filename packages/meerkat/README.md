# Meerkat

Unprivileged macOS system telemetry, system events, and capability-gated
TypeScript rules (`meerkatd`, `meerkat`, and `Meerkat.app`), ported from
[gkze/meerkat](https://github.com/gkze/meerkat). Build it with
[Cargo](https://doc.rust-lang.org/cargo/) and
[SwiftPM](https://www.swift.org/documentation/package-manager/). macOS only.

[Isomer.ts](Isomer.ts) exports `cli`, `appExecutable` and `license` for
[Isomer](../isomer). The [integration test](src/Isomer.integration.ts)
checks the [generated handles](src/SwiftExecutables.ts) against
[Package.swift](Package.swift) and delivers a copy of the [license](LICENSE)
into private state. After changing executable names, run
`bun --no-install packages/isomer/src/Bin.ts swift packages/meerkat`
from the repository root. Append `--check` to detect drift without writing.
Use the existing [build command](src/Build.ts) to produce the app.
Planning the CLI grants no authority to build or install it.

## What it provides

- **`meerkatd` daemon** ([`Sources/meerkatd`](Sources/meerkatd),
  [`Sources/MeerkatDaemon`](Sources/MeerkatDaemon),
  [`Sources/meerkat-runtime`](Sources/meerkat-runtime)): observes macOS system
  events (`appearance.theme` via `NSApplication.shared.effectiveAppearance` KVO
  and `AppleInterfaceThemeChangedNotification`, `display.topology` and
  `display.reconfigured`, `power.source`, and the full
  [`MeerkatKit`](Sources/MeerkatKit) [event catalog](Events.md)) and runs TypeScript rules in
  `~/.config/meerkat/rules` inside an embedded [Deno](https://deno.com) runtime.
  If display callback registration fails, [the display sources](Sources/MeerkatKit/Events/Families/Devices.swift)
  end `display.reconfigured` with the error and keep `display.topology` running
  on screen notifications alone. Daemon status reports this fallback.
- **`meerkat` CLI and `Meerkat.app` dashboard** ([`Sources/meerkat`](Sources/meerkat),
  [`Sources/MeerkatApp`](Sources/MeerkatApp)): controls the daemon, inspects
  rules/events/launchd jobs, and exposes an MCP server.
  The [job listing](Sources/MeerkatKit/Launchd/LaunchJobs.swift) combines
  the GUI, user and system domains. Run the [CLI regression test](Tests/CLITests/CLITests.swift)
  against an optimized binary to verify each domain retains its jobs.
- **Effect build & test CLI** ([`src/Build.ts`](src/Build.ts),
  [`src/Cli.ts`](src/Cli.ts), [`src/Bin.ts`](src/Bin.ts),
  [`Tools/Bundler`](Tools/Bundler)): builds the Rust workspace
  ([`Cargo.toml`](Cargo.toml)) and Swift 6.4 targets
  ([`Package.swift`](Package.swift)) against the pinned macOS SDK (`SDKROOT`
  from [`packages/mise-apple-sdk`](../mise-apple-sdk)), stages the lint
  toolchain, assembles/signs `Meerkat.app` (`actool` for `.icon` compilation
  still uses [`packages/xcode`](../xcode)), and mounts as `universe meerkat` in
  [`apps/cli-universe`](../../apps/cli-universe). `universe meerkat test`
  runs the Swift tests. It stages the lint tools and builds the locked
  release [runtime](Sources/meerkat-runtime) first, because
  [the linker settings](Package.swift) use it even for debug builds. hk's
  slow profile ([`.config/hk.pkl`](../../.config/hk.pkl)) runs it after
  Clippy and `cargo test` on the Rust workspace.
- **Bootstrap wiring** ([`mise.toml`](mise.toml)): installs `Meerkat.app` into
  `~/Applications/Meerkat.app`, registers the LaunchAgent via `SMAppService`,
  and links `~/.local/bin/meerkat`. On a Mac with a separately installed
  signed bundle and a working CLI link, set `meerkat_use_installed = true`
  under `[vars]` in the local device configuration. Bootstrap then checks
  the registered agent with `meerkat agent status` and leaves the bundle alone.

## Generating the rule runtime

Run `universe meerkat bundle-effect` after changing the locked
[Effect](https://effect.website) dependency or [generator](src/EffectBundle.ts).
The [repository setup task](../../mise.toml) generates both files on a fresh
checkout. The [Meerkat CLI](src/Cli.ts) also generates them before builds,
tests and releases. Run the generator first when invoking Cargo directly.

The [runtime](Sources/meerkat-runtime) embeds the JavaScript bundle.
The [rule compiler](Sources/MeerkatRules/RuleCompiler.swift) and editors use
the matching TypeScript declarations. Both files stay out of Git.
`universe meerkat bundle-effect --check` regenerates them in memory or
temporary storage and checks for byte-for-byte agreement.

Rule handlers receive the event and its metadata and return an Effect.
Inside `Effect.gen`, use `yield* State` for persistent state and request
services such as `Notify` through the rule's capabilities. The
[low-battery rule](Sources/meerkat-rules/examples/low-battery.ts) shows both.
Use `meerkat effects` to look up service methods and grants.

## Build and assemble the app

The [native build](src/Native.ts) runs the locked [Cargo](Cargo.toml) and
[SwiftPM](Package.swift) projects directly.
The [runtime build](src/RuntimeBuild.ts) checks that SwiftPM links the exact
static archive Cargo produced and verifies the generated bindings against
it. The [toolchain step](src/LintToolchain.ts) stages the lint tools.
The [build](src/Build.ts) uses the deployment target from SwiftPM.

Run `universe meerkat build` to assemble and sign `build/Meerkat.app` in
this package. The [bundler](Tools/Bundler/Bundler.swift) uses an explicit
`--identity` first, then `MEERKAT_SIGNING_IDENTITY`, then a single eligible
keychain identity. Use `--identity -` for an ad hoc signature when checking
the bundle. The daemon requires clients signed by the same team.

Before replacing a working installation, check the saved rules with the
candidate app's compiler from this package directory. This also checks
prebuilt apps for a mismatch between the embedded runtime declarations and
the APIs the rules use.

```sh
build/Meerkat.app/Contents/MacOS/meerkat rules check ~/.config/meerkat/rules
```

After installation, run `meerkat rules list` to check the daemon's load
report. Use `meerkat rules dry-run <file>` to exercise a handler with its
effects captured.

To inspect the app before signing, set `OUT` to a private directory and
choose a fresh destination for the app itself. Run this command from the
repository root.

```sh
universe meerkat build --assemble-only --output "$OUT/Meerkat.app"
```

This mode excludes signing, installation and release. The
[assembly step](src/Build.ts) omits signing and notarization credentials
from the bundler's environment. Both modes require full
[Xcode](https://developer.apple.com/xcode/) for icon compilation.
Compile the icon from source for every clean assembly. Compare the entire
unsigned bundle byte for byte, including `Assets.car` and `AppIcon.icns`.
Repeated builds have produced different catalogs on one host and different
fallback icons across hosts with the same Xcode build. Keep reproducibility
blocked until independent builds agree. Do not cache a compiled icon as a
release input or exclude either file from the comparison.

## Check the network filter

From this package, run the isolated [filter tests](Tests/MeerkatNetworkFilterTests)
and build the [extension](Sources/MeerkatNetworkFilterExtension) directly.
The [manifest](Package.swift) selects the same targets as the app and omits
unrelated external dependencies. Use separate scratch paths for each profile.

```sh
swift test -Xbuild-tools-swiftc -DMEERKAT_FILTER_TESTS \
  --scratch-path .build/filter-tests
swift build -Xbuild-tools-swiftc -DMEERKAT_FILTER_EXTENSION \
  --product MeerkatNetworkFilterExtension --scratch-path .build/filter-extension
```

## Capabilities

The [surface catalog](Sources/MeerkatIPC/SurfaceCatalog.swift) generates the
[capability matrix](Capabilities.md). Read it with `meerkat capabilities --json`,
[Model Context Protocol](https://modelcontextprotocol.io) (MCP) resource
`meerkat://capabilities`, or **Settings › Developer**. The matrix describes
available operations. Use `tools/list` for the current session's permissions.
Regenerate the document with `meerkat capabilities > Capabilities.md` from this
directory after building the [CLI](Sources/meerkat).

In **Samples**, record labeled windows or inspect recent metrics. The CLI
equivalent for the latter is `meerkat history LABEL --limit 20`. The MCP
`samples_record` action requires an explicit grant in `mcp.actions` and access
to the events behind `system_sample`. Each write applies the daemon's store
budget. Clients cannot choose a database path or trim a label.

In **Settings › Developer**, validate a configuration draft or save it with
**Save As**. Saving over the live configuration updates the daemon's policy.
Reload to check which settings took effect.

**Rule Tools** checks or formats the current draft. MCP accepts a `text`
argument for `rules_lint`, `rules_format` and `config_check`. Rule previews
use an isolated directory and bundled policy. Local imports and custom project
settings require the full directory checks. Use `rules_template` with a `file`
name to generate source. Only the local user can install that source.

## Archive safety

The [bundler](Tools/Bundler/Bundler.swift) writes `--archive PATH` to a
temporary file beside the destination and publishes the ZIP atomically.
Use `--overwrite-archive` to replace an existing regular file. Directories
and symbolic links are always refused.

## How it fits in

Devices on macOS link this package into `mise-config/conf.d/` (for example
[`apps/device-zeus`](../../apps/device-zeus)). Feature packages deploy their own
Meerkat rules into `~/.config/meerkat/rules` via `[dotfiles]`
([`packages/appearance`](../appearance) for appearance theme switching,
[`packages/macos-desktop`](../macos-desktop) for BetterDisplay on external
monitors and FlashSpace on battery power), replacing standalone watcher
LaunchAgents.

The [release planner](Tools/ReleaseVersion/ReleasePlan.swift) reads only
`meerkat/v<version>` tags. It also counts the last standalone release,
`0.2.0-alpha.5`, so a fresh checkout cannot republish it or ship an older version.

## CI and releases

The [release builder](src/ReleaseResources.ts) follows the locked SwiftPM
build plan from the shipped executables to their resource targets. It
refreshes only those outputs and passes their declared paths to the
[bundler](Tools/Bundler/Bundler.swift). A stale sibling resource bundle
cannot add itself to a release.

The [GitHub Actions workflow](../../.github/workflows/meerkat.yml) runs
Clippy, `cargo test`, `universe meerkat test` and `universe meerkat build` on
the Mac. It runs the
[Bun](https://bun.sh) tests on Linux for relevant pull requests and pushes
to `main`. Manual runs check a ref without publishing. For trusted branches,
set the repository variable `MEERKAT_RUNNER` to an isolated Apple silicon
runner label with macOS 27 and full [Xcode](https://developer.apple.com/xcode/)
selected. Fork pull requests only run the Linux job. The Mac runs the native
tests, builds an ad hoc signed app and verifies its signature. The bundled
CLI checks and lints the [examples](Sources/meerkat-rules/examples). The
[launchd regression test](Tests/CLITests/CLITests.swift) also runs against
that optimized CLI to verify that the combined listing preserves each
domain's jobs.

Before enabling distribution:

1. Configure a separate ephemeral Mac with the same prerequisites, the
   [GitHub CLI](https://cli.github.com), [Infisical](https://infisical.com)
   and a Developer ID Application identity in its keychain. Set
   `MEERKAT_RELEASE_RUNNER` to its label. Restrict access to this runner
   and its credentials to the release workflow on `main` at the runner
   provider. A label alone does not isolate a runner in a public repository.
2. Protect the `meerkat-release` environment with a `main` deployment rule
   and reviewer approval. Provision the runner for noninteractive Infisical
   access to the `prod` environment's `/meerkat` folder. The
   [bundler](Tools/Bundler/Bundler.swift) receives `MEERKAT_SIGNING_IDENTITY`,
   `MEERKAT_NOTARY_KEY_ID`, `MEERKAT_NOTARY_ISSUER` and `MEERKAT_NOTARY_KEY`
   via `infisical run`. The last value is the path to the runner's existing
   read-only notary key mount. Keep key material out of the checkout.
3. Review the generated `.build/THIRD_PARTY_NOTICES` before enabling
   `MEERKAT_RELEASE=true` in repository variables. The
   [collector](src/Notices.ts) includes package metadata and available
   top-level license files. Check upstream notices for prebuilt components
   and dependencies that omit license texts from their distributions.

To ship, update [the release notes](RELEASE.md) and bump `appVersion` in
[Build.ts](src/Build.ts).
Run `universe meerkat plan` in a full checkout with tags. The
[planner](Tools/ReleaseVersion/ReleasePlan.swift) skips published versions
and rejects untagged downgrades. After checks pass on `main`, the
release job rechecks the tags, runs `universe meerkat release` to sign,
notarize, staple and archive the app, then publishes the ZIP and notices at
`meerkat/v<version>`. A prerelease suffix marks a prerelease. The release
leaves the repository-wide latest designation alone.

## TypeScript tools

The [toolchain step](src/LintToolchain.ts) bundles the native [tsrs](https://github.com/oxc-project/tsrs)
compiler and the matching Rust `tsrs-lint` binary from the
[tsrs_lint crate](https://crates.io/crates/tsrs_lint). Keep both versions
aligned in [mise.toml](../../mise.toml). [Oxlint](https://oxc.rs/docs/guide/usage/linter)
receives the bundled executable path through `OXLINT_TSGOLINT_PATH`.
