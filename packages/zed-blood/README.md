# zed-blood

A [Zed](https://zed.dev) extension for [Blood](https://blood-lang.org)
(`*.blood`): syntax highlighting from Anomaly's official grammar and the
compiler's own language server, `blood lsp`.

## What it provides

- **Extension manifest** ([`extension.toml`](extension.toml)): pins the
  [tree-sitter-blood](https://github.com/anomalyco/tree-sitter-blood) grammar
  from [the shared grammar pin](../repository-policy/package.json) and registers the `blood` language server.
- **Language definition** ([`languages/blood`](languages/blood)): comments,
  brackets and the Tree-sitter queries. The queries come from the grammar's
  repository at the pinned commit ([MIT](LICENSE)). Zed reads them only
  from the extension. The [generator](../repository-policy/src/Grammars.ts)
  formats them and checks them for drift.
- **WASM extension** ([`src/blood.rs`](src/blood.rs),
  [`Cargo.toml`](Cargo.toml)) runs `blood lsp` from the project shell's `PATH`.
  Projects can override the path, arguments and environment with
  `lsp.blood.binary` in Zed settings.

## How it fits in

[Project settings](../../.zed/settings.json) enable the server for Blood.
Install the compiler on the project shell's `PATH`. In Zed, run
`zed: install dev extension` and select [this directory](.), as with
[`packages/zed-efm`](../zed-efm). [Neovim](https://neovim.io) uses the
same grammar commit through [`packages/neovim`](../neovim).
