# zed-efm

A [Zed](https://zed.dev) extension that runs
[efm-langserver](https://github.com/mattn/efm-langserver), so linters with no
language server of their own report in Zed as any server does.

## What it provides

- **The `efm` language server** for Lua (including EmmyLua), Markdown
  (`agnix`), YAML, Swift, Shell Script, Git Config and SSH Config
  ([`extension.toml`](extension.toml) maps each to the language id efm's
  configuration uses). Zed only shows diagnostics that come from a language
  server, and none existed for these linters.
- **The command from the project:** `lsp.efm.binary` in a project's
  `.zed/settings.json` (path, arguments, environment), otherwise
  `efm-langserver` on the project shell's `PATH`. It never downloads a
  server. [`src/efm.rs`](src/efm.rs) is the whole extension.

## How it fits in

The repository's `mise.toml` installs efm-langserver, and
[`.config/efm-langserver.yaml`](../../.config/efm-langserver.yaml) runs hk's
`agnix`, selene, yamllint, SwiftLint, `zsh -n` and editorconfig-checker
commands on each saved file. Neovim runs the same linters through nvim-lint
([packages/neovim](../neovim), `.nvim.lua`), except Markdown, where Neovim uses
`agnix-lsp` directly.

Zed installs extensions from its registry only through user settings, and
this one isn't published there: install it once per machine with the
command palette's **zed: install dev extension**, choosing this directory.
Zed compiles it to WebAssembly (`wasm32-wasip2`, added through rustup if
missing). As a member of the Cargo workspace it shares `Cargo.lock`,
`deny.toml` and the lint levels; hk's rustfmt and Clippy steps check it.
