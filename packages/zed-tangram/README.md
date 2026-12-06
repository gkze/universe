# Zed tangram

A [Zed](https://zed.dev) extension that runs
[Tangram](https://www.tangram.dev)'s built-in language server (`tg lsp`) for
`tangram.ts` and `*.tg.ts` modules.

## What it provides

- **Extension manifest** ([`extension.toml`](extension.toml)) and **language
  definition** ([`languages/tangram-typescript/config.toml`](languages/tangram-typescript/config.toml)):
  registers the `Tangram TypeScript` language (`tangram.ts`, `*.tg.ts`) and
  attaches the `tangram` language server to it.
- **WASM extension** ([`src/tangram.rs`](src/tangram.rs),
  [`Cargo.toml`](Cargo.toml)): resolves `lsp.tangram.binary` from
  [`.zed/settings.json`](../../.zed/settings.json) (falling back to `tg lsp` on
  the project shell's `PATH`) without downloading any external binary.

## How it fits in

Zed has no `tangram` extension in its official registry, so this package fills
the same role as [`packages/zed-efm`](../zed-efm): install it once in Zed via
`zed: install dev extension` pointing at `packages/zed-tangram`. Root
[`Cargo.toml`](../../Cargo.toml) includes it in the workspace so `rustfmt`,
`clippy`, and `cargo-deny` check it alongside the other Rust crates.
