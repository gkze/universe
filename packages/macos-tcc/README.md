# macos-tcc

A library-first macOS TCC (Transparency, Consent, and Control) privacy-list
auditor and System Settings pane cleaner. macOS only.

## What it provides

- **The `TCCAuditCore` library** ([`Package.swift`](Package.swift),
  [`src/TCCAuditCore/`](src/TCCAuditCore/)): pure [Swift](https://www.swift.org) 6 domain model,
  read-only `SQLite3` adapter for
  `/Library/Application Support/com.apple.TCC/TCC.db`, `Info.plist` bundle
  indexer, exact-match `lsregister -dump` LaunchServices parser, deterministic
  verdict classifier, [XDG](https://specifications.freedesktop.org/basedir-spec/latest/) policy loader, native `AppKit`/`ApplicationServices`
  Accessibility bridge, and fail-closed pane-removal state machine.
- **The `tcctool` CLI** ([`src/tcctool/`](src/tcctool/)): thin
  [`swift-argument-parser`](https://github.com/apple/swift-argument-parser)
  facade exposing `tcctool audit`, `tcctool clean`, and `tcctool remove`.
- **Policy configuration schema**
  ([`config.schema.json`](config.schema.json)): `tcctool` stays person- and
  org-neutral by reading optional keep-list prefixes, bundle identifiers, and
  extra application globs from `~/.config/tcctool/config.json` (or `--config`).
- **Bootstrap install** ([`mise.toml`](mise.toml)): builds the release binary in
  `post-tools`, installs it to `~/.local/bin/tcctool`, and declares
  `bin_allow_macos_tcc` for [`packages/xdg`](../xdg).
- **Tests** ([`tests/TCCAuditTests/`](tests/TCCAuditTests/)): Swift Testing unit
  and CLI integration tests covering database decoding, bundle indexing,
  LaunchServices parsing, classification, fail-closed removal state transitions,
  and CLI exit codes.

[Pane navigation](src/TCCAuditCore/AXPrivacyNavigation.swift) uses the Privacy
& Security overview when a direct link is unreliable. On macOS 27.3 the old
Accessibility link opens System & App Protection Override. Navigation requires
a unique matching button and verifies the destination title before selection.
Send Keystrokes stays unavailable when no matching navigator exists.

[The Accessibility reader](src/TCCAuditCore/AXPaneTree.swift) scopes rows to
one list in the focused window. It checks row identities against `AXRows`
regardless of order. Only a list that does not support that attribute can
use a matching `AXRowCount` instead. Once observed, `AXRows` stays required.
Unreadable or mixed toggle values block selection. A unique Remove button
must share the list's control group. The reader accepts the button's
`AXDescription` when it has no title. The [section resolver](src/TCCAuditCore/AXPermissionSection.swift)
restricts screen capture to the Screen & System Audio Recording heading,
excluding the separate audio-only list. It recognizes the Accessibility
empty-state message only before binding a list. Incomplete initial reads
retry within the pane timeout while the title matches.

[Removal verification](src/TCCAuditCore/TCCRemover.swift) requires two
consecutive complete observations in the same window and list. The original
element and name must disappear while the other row names remain. An
interrupted or incomplete confirmation at the deadline yields `RowsUnavailable`.
Verification covers the displayed list only.

## How it fits in

Devices that run macOS link this package in `mise-config/conf.d/` and optionally
supply `~/.config/tcctool/config.json` for MDM or device-specific keep-lists.
The [`audit-system`](../skills/files/skills/audit-system/SKILL.md) skill in
[`packages/skills`](../skills) uses `tcctool`
for its [`tcc`](../skills/files/skills/audit-system/references/tcc.md) audit mode.
