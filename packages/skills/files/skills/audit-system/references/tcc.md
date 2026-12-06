# TCC privacy-list audit

Audit macOS privacy lists (TCC: Full Disk Access, Accessibility, Screen
Recording, Input Monitoring, Send Keystrokes, Developer Tools) for stale
entries and debug cross-app `EPERM` permission failures.

`tcctool` (installed on `PATH`, e.g., `~/.local/bin/tcctool`) is the primary
operational surface of this mode. It reads
`/Library/Application Support/com.apple.TCC/TCC.db` in read-only mode and
drives System Settings privacy panes through the native Accessibility API. If
`tcctool` is not installed on the target Mac, fall back to read-only inspection
of `TCC.db` (via `sqlite3 -readonly`) and report actionable rows for manual
removal in System Settings.

## Flow

```mermaid
flowchart TD
  A[Index installed apps] --> B[Read TCC.db read-only]
  B --> C[Classify rows via tcctool audit]
  C --> D[Propose removable dead-path rows]
  D --> E[Dry run via tcctool clean or remove --dry-run]
  E --> F{Unique pane match}
  F -- no --> G[Report as skipped or refused]
  F -- yes --> H[Press Remove in System Settings]
  H --> I[User authenticates with Touch ID or password]
  I --> J[Verify with tcctool audit]
```

## Command surface

```sh
tcctool audit                     # stale and unrecognized rows (default)
tcctool audit --all               # include live and Apple-system rows
tcctool audit --json              # {"rows": [...], "actionable": N}

tcctool clean --dry-run           # select + verify every actionable row
tcctool clean                     # press Remove per row (Touch ID per row)
tcctool clean --json              # {"results": [...], "failed": N, "skipped": N}

tcctool remove <pane> <name> --dry-run   # prove one row matches uniquely
tcctool remove <pane> <name>             # select + Remove that one row
```

Valid `<pane>` values: `Privacy_AllFiles`, `Privacy_Accessibility`,
`Privacy_ScreenCapture`, `Privacy_ListenEvent`, `Privacy_PostEvent`,
`Privacy_DeveloperTool`. Optional `--config <path>` overrides the default XDG
policy file (`$XDG_CONFIG_HOME/tcctool/config.json`, or
`~/.config/tcctool/config.json`).

Exit codes: `0` when all requested work succeeded (including a clean dry run or
nothing actionable), `1` when any requested removal did not complete, `2` when
`TCC.db`, LaunchServices, or the config file could not be read.

| `audit` status    | Meaning                                                                              |
| ----------------- | ------------------------------------------------------------------------------------ |
| `dead-path`       | Path client whose binary no longer exists and whose pane name is unique (actionable) |
| `hidden-orphan`   | Unregistered bundle ID; System Settings hides the row and it is inert                |
| `name-ambiguous`  | Two or more visible rows share this display name; automated targeting refused        |
| `policy-kept`     | Protected by `~/.config/tcctool/config.json` (MDM or known-keep identity)            |
| `unrecognized`    | Row whose service key, client kind, auth value, or column type is unknown            |
| `live` / `system` | Valid installed client or Apple-owned entry (`--all` only)                           |

## Ground rules and invariants

- **Read-only DB, GUI removal only.** `/Library/Application Support/com.apple.TCC/TCC.db`
  is SIP-protected against writes even as root. Reading it requires the
  invoking terminal to hold **Full Disk Access** (`exit 2` with an FDA hint is
  expected otherwise, not DB corruption). Never parse screens when `TCC.db`
  answers, and never suggest Recovery OS DB surgery for routine maintenance.
- **Match by bundle ID, never display name.** `tcctool` indexes `Info.plist`
  under `/Applications`, `~/Applications`, `/System/Applications`, and
  configured `extraAppGlobs`, plus exact whole-token `identifier:` records from
  `lsregister -dump` (never Spotlight/`mdfind` and never substring matches).
  Apps routinely rebrand while keeping their bundle ID, and Screen Recording
  retains grant-time display labels.
- **Respect refusals and inert rows.** Never hand-pick between duplicate names
  marked `name-ambiguous`, and never chase `hidden-orphan` rows (`tccutil reset`
  fails with `-10814` for unregistered apps). **Never** create stub apps or
  impersonate bundle IDs to unlock rows.
- **Policy keep-list authority.** Protected MDM/company identities live in
  `~/.config/tcctool/config.json` (declared by the device or user config). Do
  not work around `policy-kept` rows; edit the config deliberately if policy
  changes.
- **Always dry-run first** when a pane row name is not obviously unique.
  `tcctool` verifies the active pane title (`AXTitle`) before touching any row
  and re-verifies it around every disappearance poll so a pane switch reports
  `Unverified` rather than a false `Removed`. Touch ID / password prompts belong
  to a separate trusted process and are never automated; verify removal with
  `tcctool audit` afterward.

## Permission-failure debugging (EPERM)

When an app reports it "couldn't read" another app's data (for example browser
cookie/profile imports or cross-app automation):

1. Check the failing app's logs for `EPERM`; UI messages usually hide TCC
   denials behind generic read errors.
1. Confirm the target path exists and is fresh (distinguish a stale profile
   from a permission denial).
1. Grant the reading app the required service (typically Full Disk Access) in
   System Settings, then **fully quit and restart** the app so cached failures
   clear.
1. Verify the grant in `TCC.db` via `tcctool audit --all` (`auth = ON`,
   `auth_value = 2`), not the toggle UI alone.

## AX implementation notes

Recorded so dead ends are not re-explored:

- Pixel clicks fail to select rows in System Settings privacy tables; selection
  uses `AXSelected`.
- The `"Remove"` button enters the AX tree only after a row is selected.
- Screen Recording carries a second audio-only outline; row matching spans all
  outlines and requires uniqueness.
- Row labels live on `AXStaticText`'s `AXValue`; `AXDescription` returns a
  generic role string.
- Secure authentication prompts are invisible to the AX tree and are never
  automated.
