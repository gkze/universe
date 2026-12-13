# Meerkat

Unprivileged macOS system telemetry, system events, and capability-gated
TypeScript rules (`meerkatd`, `meerkat`, and `Meerkat.app`), ported from
[gkze/meerkat](https://github.com/gkze/meerkat) and migrated from
[Buck2](https://buck2.build) to [Tangram](https://www.tangram.dev) +
[Cargo](https://doc.rust-lang.org/cargo/) +
[SwiftPM](https://www.swift.org/documentation/package-manager/). macOS only.

## What it provides

- **`meerkatd` daemon** ([`Sources/meerkatd`](Sources/meerkatd),
  [`Sources/MeerkatDaemon`](Sources/MeerkatDaemon),
  [`Sources/meerkat-runtime`](Sources/meerkat-runtime)): observes macOS system
  events (`appearance.theme` via `NSApplication.shared.effectiveAppearance` KVO
  and `AppleInterfaceThemeChangedNotification`, `display.topology` and
  `display.reconfigured`, `power.source`, and the full
  [`MeerkatKit`](Sources/MeerkatKit) event catalog) and runs TypeScript rules in
  `~/.config/meerkat/rules` inside an embedded [Deno](https://deno.com) runtime.
- **`meerkat` CLI and `Meerkat.app` dashboard** ([`Sources/meerkat`](Sources/meerkat),
  [`Sources/MeerkatApp`](Sources/MeerkatApp)): controls the daemon, inspects
  rules/events/launchd jobs, and exposes an MCP server.
- **Effect build & test CLI** ([`src/Build.ts`](src/Build.ts),
  [`src/Cli.ts`](src/Cli.ts), [`src/Bin.ts`](src/Bin.ts),
  [`Tools/Bundler`](Tools/Bundler)): builds the Rust workspace
  ([`Cargo.toml`](Cargo.toml)) and Swift 6.4 targets
  ([`Package.swift`](Package.swift)) against the pinned macOS SDK (`SDKROOT`
  from [`packages/mise-apple-sdk`](../mise-apple-sdk)), stages the lint
  toolchain, assembles/signs `Meerkat.app` (`actool` for `.icon` compilation
  still uses [`packages/xcode`](../xcode)), and mounts as `universe meerkat` in
  [`apps/cli-universe`](../../apps/cli-universe). [`tangram.ts`](tangram.ts)
  wires the package into [`packages/tangram`](../tangram)'s check graph.
- **Bootstrap wiring** ([`mise.toml`](mise.toml)): installs `Meerkat.app` into
  `~/Applications/Meerkat.app`, registers the LaunchAgent via `SMAppService`,
  and links `~/.local/bin/meerkat`.

## Archive safety

The [bundler](Tools/Bundler/Bundler.swift) writes `--archive PATH` to a
temporary file beside the destination and publishes the ZIP atomically.
Use `--overwrite-archive` to replace an existing regular file. Directories
and symbolic links are always refused.

## How it fits in

Devices on macOS link this package into `mise-config/conf.d/` (for example
[`apps/device-zeus`](../../apps/device-zeus)). Feature packages deploy their own
Meerkat rules into `~/.config/meerkat/rules` via `[dotfiles]`
([`packages/catppuccin`](../catppuccin) for appearance theme switching,
[`packages/macos-desktop`](../macos-desktop) for BetterDisplay on external
monitors and FlashSpace on battery power), replacing standalone watcher
LaunchAgents.
