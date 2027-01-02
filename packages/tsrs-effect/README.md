# TSRS Effect bindings

In-memory [TypeScript](https://www.typescriptlang.org) type-checking backed by
[`oxc-project/tsrs`](https://github.com/oxc-project/tsrs) as an
[Effect](https://effect.website) API through
[`napi-rs`](https://github.com/napi-rs/napi-rs).

## What it provides

- **`OverlayFs` native addon** ([`src/native.rs`](src/native.rs)): mounts
  in-memory virtual files over the OS filesystem via `tsrs_vfs::FS` and
  collects diagnostics through `tsrs_execute`'s `diagnostic_sink` with zero
  temp files and zero subprocesses.
- **`Tsrs` Effect service** ([`src/index.ts`](src/index.ts)): exposes
  `checkFiles`, `checkText`, `normalizeDiagnostic`, and `diagnosticsForFile`
  with typed `TsrsError` failures.
- **Composable CLI** ([`src/Cli.ts`](src/Cli.ts), mounted as
  `universe tsrs-effect` in [`apps/cli-universe`](../../apps/cli-universe)).
