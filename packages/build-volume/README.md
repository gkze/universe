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
  (`status`, `ensure`) mounted in [`apps/cli-universe`](../../apps/cli-universe)
  and runnable standalone as `universe-build-volume`.
- **Session environment** ([`files/environment.d/15-build-volume.conf`](files/environment.d/15-build-volume.conf)):
  sets `BUILD_VOLUME=/Volumes/Build`, redirects `XDG_CACHE_HOME` and
  `CARGO_TARGET_DIR` onto it, and lets [`packages/runtimes`](../runtimes) place
  `RUSTUP_HOME` and `CARGO_HOME` there.
- **Mise contract** ([`mise.toml`](mise.toml)): exposes `vars.build_volume_root`
  for consumer packages such as [`packages/tangram`](../tangram) and reconciles
  `/Volumes/Build` in `post-packages`.

## How it fits in

Devices that want Spotlight (`mds`) and `fseventsd` isolated from heavy build
and store churn link this package in `mise-config/conf.d/`. Only reproducible,
disposable state belongs on `/Volumes/Build` (Time Machine is excluded).
