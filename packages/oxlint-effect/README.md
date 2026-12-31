# oxlint-effect

Run [Oxlint](https://oxc.rs/docs/guide/usage/linter)'s native linter ([Oxc](https://oxc.rs)'s `oxc_linter` crate)
in-process as an [Effect](https://effect.website) API, through a [napi-rs](https://github.com/napi-rs/napi-rs) Node-API module.

```ts
import * as Oxlint from "@universe/oxlint-effect";
import { Effect } from "effect";

const diagnostics = Oxlint.lintText("example.ts", "debugger;").pipe(
  Effect.provide(Oxlint.Oxlint.layer),
);
```

## How it fits together

| Part                                                                   | Role                                                                                       |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| [`src/native.rs`](src/native.rs)                                       | Lints source text in memory, the way Oxlint's language server does                         |
| [`src/native.js`](src/native.js), [`src/native.d.ts`](src/native.d.ts) | The loader and types napi-rs generates from [`src/native.rs`](src/native.rs)               |
| [`src/index.ts`](src/index.ts)                                         | Lifts the native calls into Effect, failing with a tagged `OxlintError`                    |
| [`Cargo.toml`](Cargo.toml)                                             | Pins every Oxc crate to one Git revision, checked against [`Cargo.lock`](../../Cargo.lock) |

## Build and verify

From the workspace root, use [`universe oxlint-effect`](../../apps/cli-universe)
or [`bun packages/oxlint-effect/src/Bin.ts`](src/Bin.ts) with one of the
following commands. They share one [native build](src/Build.ts).

- `build` stages the native addon and tests it with the wrapper in a fresh
  [Bun](https://bun.sh) process. It installs the loader, declarations and
  ignored binary. [Setup](../../mise.toml) uses this path.
- `verify` compares both generated files with the working tree on every
  invocation. Only a match permits installing the binary.
  The [hk](https://hk.jdx.dev) [slow hook](../../.config/hk.pkl) runs this check.
- `mise run isomer:oxlint-effect` runs the [consumer test](../../apps/cli-universe/src/Isomer.integration.ts).
  A [private copy](src/BuildFixture.ts) starts with the tracked bindings.
  The test gives [Isomer](../isomer) the bundle to install before and after
  a wrapper edit. It verifies every file, replays both requests and imports
  the public package to check the new export. Each state has a separate
  clean build. The compiler runs on the host. The checkout stays untouched.
- `qualify` also starts a clean [Cargo](https://doc.rust-lang.org/cargo/)
  build in a fresh target directory and compares the complete native binary,
  generated interfaces and [diagnostic observations](src/Probe.ts). It runs
  the bundled package outside the checkout with automatic installs disabled.
  Both installation checks compare the names and bytes of every regular
  file, including the public manifest and generated JavaScript chunks,
  before probing the installed diagnostics. The installer controls file
  permissions.
  On macOS the [build script](build.rs) sets a stable dynamic library install
  name. For [release builds](../../Cargo.toml) without debug information,
  it also excludes object paths from the linker's debug records before
  the linker computes the UUID. Stripping the binary afterwards leaves a
  path-dependent UUID and signature. Qualification compares every byte,
  including both fields.

Each invocation runs the locked native build and diagnostics. Cargo owns
compiler reuse. The [event reader](src/Cargo.ts) requires one successful
completion and one matching addon. `cargo.addonFresh` records whether Cargo
reused that artifact. `cargo.rebuilt` counts all non-fresh compiler artifacts,
including dependencies. These fields describe the candidate. Qualification
reports its independent build separately under `comparison.cargo`.
A wrapper edit must rebuild zero artifacts while still regenerating the
package and running the diagnostics.

The first build needs the pinned registry and Git sources
in Cargo's cache or access to fetch them. Run the
[fast tests](src/Build.test.ts) with
`bun test ./packages/oxlint-effect/src/Build.test.ts`. For real compiler
mutations in a disposable workspace, run
`bun test --timeout 4500000 ./packages/oxlint-effect/src/Build.integration.ts`.

JS plugins and type-aware rules run in the Oxlint app, outside `oxc_linter`.
