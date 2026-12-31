# Build volume

Declarative macOS non-indexed, Case-Sensitive APFS build volume (`/Volumes/Build`)
for high-churn, disposable stores and caches. macOS only.

## What it provides

- **Library API** ([`src/Schema.ts`](src/Schema.ts),
  [`src/Plan.ts`](src/Plan.ts), [`src/Volume.ts`](src/Volume.ts)): typed
  [Effect](https://effect.website) schemas over `diskutil -plist` (via `plutil -convert json`),
  a pure reconciliation planner, and live macOS probe/apply operations,
  exported via subpath exports (`@universe/build-volume/*`).
- **Composable CLI & executable** ([`src/Cli.ts`](src/Cli.ts),
  [`src/Bin.ts`](src/Bin.ts)): exports an `effect/cli` `build-volume` command
  (`status`, `ensure`, `install-helper`, `bootstrap`) mounted in [`apps/cli-universe`](../../apps/cli-universe)
  and runnable standalone as `universe-build-volume`.
- **Session environment** ([`files/environment.d/15-build-volume.conf`](files/environment.d/15-build-volume.conf)):
  sets `BUILD_VOLUME=/Volumes/Build`, redirects `XDG_CACHE_HOME`,
  `MISE_DATA_DIR`, `HK_CACHE_DIR` and `CARGO_TARGET_DIR` onto it, and lets
  [`packages/runtimes`](../runtimes) place `RUSTUP_HOME`, `CARGO_HOME` and
  `PNPM_HOME` there.
- **Mise contract** ([`mise.toml`](mise.toml)): exposes `vars.build_volume_root`
  for consumer packages and reconciles
  `/Volumes/Build` in `post-packages`.

## Reconciliation

Use `probe` and `plan` to inspect the next phase. Pass a returned step to
`applyStep` to revalidate and apply it, or use `ensure` to run all phases.
Handwritten steps lack the original identity and are rejected. A dry run
shows only the next phase. Creation, mounting and configuration each run at
most once per call. Reconciliation never reformats an existing volume.

[Creation](src/Creation.ts) compares structured APFS inventories before and
after adding the volume. Exactly one volume must have the requested name,
and its UUID must be new to the container. Other new volumes are immaterial.
[Identity checks](src/Identity.ts) verify the container, device, UUID, mount
point and format before configuration.

For a volume it creates, the tool writes `pending` before invoking
`diskutil`, then atomically replaces it with the UUID in
`$XDG_STATE_HOME/universe/build-volume/<encoded name>.uuid`. An interrupted
creation or later UUID mismatch stops automatic adoption. Inspect the
container and mount with `diskutil apfs list` and `diskutil info`. After
confirming the intended target, replace the pending record with its uppercase
UUID without a trailing newline, or remove the record if creation never
occurred. Previously existing volumes without a record use the live checks.

## Helper installation and verification

The `post-tools` hook runs [the installer](src/Helper.ts). On first provision
of a release it builds the [Swift](https://www.swift.org/)
[helper](src/Markers/Markers.swift) as the caller and checks the bytes against
a reviewed SHA-256 pin. Installing those bytes into a root-owned, versioned
path under `/private/var/db` can prompt for authorization. The
[runner](src/MarkerCommand.ts) verifies ownership, modes and the digest
before every use. Reconciliation never compiles or elevates a temporary
executable. The release pin targets Apple silicon. Review source and build
changes and reproduce the digest independently before updating the pin.
Retain the linker's reproducible UUID. macOS can reject a privileged
executable without an `LC_UUID` load command.

The helper checks the opened mount after authentication, uses directory
descriptors for marker operations and preserves existing permissions. It
checks existing directory inodes. For a missing `.fseventsd`, the volume
owner prepares a private sibling containing `no_log` and publishes it with
an exclusive rename.

Status and dry runs never elevate. Strict `ensure` fails if restricted
inspection cannot verify `.fseventsd/no_log`. The `post-packages` bootstrap
hook warns and defers this one check when cached credentials are unavailable
and a fresh check finds no other drift. It leaves the marker untouched.
Authenticate with `sudo -v` and rerun `ensure` for a definitive result.

Run `bun test packages/build-volume/src` and
`swift test --package-path packages/build-volume` from the repository root.
The [native tests](tests/MarkerTests.swift) exercise temporary directories
and the [Swift package](Package.swift) executable without elevation.

## How it fits in

Devices that want Spotlight (`mds`) and `fseventsd` isolated from heavy build
and store churn link this package in `mise-config/conf.d/`. Only reproducible,
disposable state belongs on `/Volumes/Build` (Time Machine is excluded).
