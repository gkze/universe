# Tangram

Programmatically generated [Effect](https://effect.website) 4 runtime bundle,
full upstream TypeScript declaration mirror, `napi-rs`
[`tangram_client`](https://github.com/tangramdotdev/tangram) Node-API bridge,
and fine-grained content-addressed build & check graph for
[Tangram](https://www.tangram.dev) modules (`tangram.ts`, `*.tg.ts`).

## What it provides

- **In-process Effect 4 generator**
  ([`scripts/build-runtime.ts`](scripts/build-runtime.ts),
  [`src/surface.ts`](src/surface.ts)): discovers the complete public API surface
  of the installed `effect` package from `package.json` and `dist/index.d.ts`,
  bundles [`src/effect-bundle.ts`](src/effect-bundle.ts) +
  [`src/tangram-shim.ts`](src/tangram-shim.ts) in-process via `Bun.build` (zero
  subprocesses), mirrors `dist/**/*.d.ts` into `src/generated/types/**/*.tg.ts`,
  and emits `src/generated/effect.tg.ts` binding every top-level export to its
  exact upstream type.
- **Typed `TgService` Effect layer** ([`src/tg.tg.ts`](src/tg.tg.ts),
  [`src/schemas.tg.ts`](src/schemas.tg.ts)): wraps Tangram primitives as a
  `Context.Service` (`TgLive` backed by ambient `tg`, `makeTgMemory` for
  in-memory testing), fine-grained tagged errors (`TangramError`,
  `CommandFailedError`, `ArtifactExpectError`), and `Schema.fromJsonString`
  JSON codecs.
- **`napi-rs` `tangram_client` addon** ([`Cargo.toml`](Cargo.toml),
  [`src/native.rs`](src/native.rs), [`src/client.ts`](src/client.ts)): wraps
  upstream `tangram_client` (pinned to `v0.0.0`) as a typed Effect service
  (`TangramNativeLive` / `makeTangramNativeMemory`) with `Effect.acquireRelease`
  - `Scope` server lifecycles and zero hand-rolled HTTP/SSE.
- **Fine-grained build & check graph** ([`src/graph.tg.ts`](src/graph.tg.ts),
  [`src/ecosystems.tg.ts`](src/ecosystems.tg.ts), [`src/dag.ts`](src/dag.ts),
  [`src/ecosystem-runners.ts`](src/ecosystem-runners.ts),
  [`src/suites.ts`](src/suites.ts), [`src/repo-files.ts`](src/repo-files.ts),
  [`scripts/tg-graph.ts`](scripts/tg-graph.ts)): schedules topological waves
  across per-file sandboxed checks (`tombi`, `stylua`, `shfmt`, `pkl`, `quint`,
  per-diagram `mmdc`), sandboxed LuaUnit tests, per-package sandboxed `tsrs`
  and type-aware `oxlint`, per-test-file sandboxed `bun test` and `node --test`
  against an immutable `node_modules` layer (with explicit host fallback for
  tests that invoke `mise` or Seatbelt-blocked OS binaries), and
  language-native `cargo` and `swift test` suites.
- **Distributed `tangram.ts` & zero-arg `tg build`**
  ([`tangram.ts`](tangram.ts), [`scripts/build-tools.ts`](scripts/build-tools.ts)):
  powers per-boundary `packages/*/tangram.ts`, `apps/*/tangram.ts`, and root
  [`tangram.ts`](../../tangram.ts) so `tg --no-remotes build --no-lock .` and
  `.#test` run directly without `-A` flags.
- **XDG environment & zsh completions** ([`mise.toml`](mise.toml),
  [`completions.toml`](completions.toml)): redirects `TANGRAM_CONFIG` and
  `TANGRAM_DIRECTORY` into `$XDG_CONFIG_HOME/tangram` and
  `$XDG_DATA_HOME/tangram`, and registers `tg shell completion zsh`.

## How it fits in

Root [`mise.toml`](../../mise.toml) installs `tg` and `conda:xz-tools` (which
provides `liblzma.5` that `tg` dynamically loads at server start) and defines
`mise run tangram:build`, `mise run tangram-native:build`, `mise run tangram:tools`,
and `mise run graph`. [`.config/hk.pkl`](../../.config/hk.pkl) runs
[`scripts/tg-verify.ts`](scripts/tg-verify.ts) (`tangram-verify`, under
`--slow`) to execute `tg check --locked .` across all boundary units and
`tg build --no-lock ./packages/tangram#verify`.
