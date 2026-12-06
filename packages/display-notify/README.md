# display-notify

An event-driven macOS external display watcher, in the spirit of `dark-notify`.
macOS only.

## What it provides

- **The `display-notify` binary** ([`Package.swift`](Package.swift),
  [`src/`](src/)): a small Swift 6 executable that runs a headless
  `NSApplication` loop (`.prohibited` activation policy) observing
  `NSApplication.didChangeScreenParametersNotification`, classifies online
  displays via `CGGetOnlineDisplayList` and `CGDisplayIsBuiltin`, and reports
  `external` (at least one non-built-in display online) or `builtin` (only
  built-in displays).
  - `display-notify` prints `external` or `builtin` on startup and on every
    state change.
  - `display-notify -c <command>` stays resident and runs `<command>` with the
    state appended as the last argument on startup and on each change.
  - `display-notify --once` (`-e`) reports the current state once and exits.
- **Bootstrap install** ([`mise.toml`](mise.toml)): requires the latest Swift
  toolchain on macOS, builds the release binary in `post-tools`, installs it to
  `~/.local/bin/display-notify`, and declares `bin_allow_display_notify` for
  [packages/xdg](../xdg/README.md).
- **Tests** ([`tests/DisplayNotifyTests/`](tests/DisplayNotifyTests/)): Swift
  Testing unit and CLI integration tests for display classification, transition
  deduplication, and `swift-argument-parser` CLI behavior.

## How it fits in

Devices that want event-driven display automation (such as
[packages/macos-desktop](../macos-desktop/README.md)'s `betterdisplay-external`
LaunchAgent) link this package in `mise-config/conf.d/`.
