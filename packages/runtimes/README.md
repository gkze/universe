# runtimes

Language runtimes and toolchains: Bun (which runs this repository's
TypeScript), Python with uv, Rust, and Perl, Ruby and Tcl in place of the
OS's old copies.

## What it provides

- **Tools:** Bun canary (the rolling, attestation-verified release), Python,
  uv, Rust stable with nightly beside it, Perl (relocatable-perl), Ruby
  (mise's precompiled builds) and Tcl (conda-forge). Rust carries mise's
  `mr_boxington` option, so plain `cargo` builds restore compiler outputs
  from mbx's shared store; `mr-boxington` is its own independently versioned
  tool beside it.
- **Environment** ([`files/environment.d/20-runtimes.conf`](files/environment.d/20-runtimes.conf)):
  the runtimes' homes and caches under XDG.
- **Global Bun config** ([`files/bunfig.toml`](files/bunfig.toml), linked
  as `~/.config/.bunfig.toml`): the isolated linker for every install, so no
  project resolves an undeclared dependency through hoisting. A project's own
  `bunfig.toml` still overrides it key by key, as opencode's
  `linker = "hoisted"` does.
- **Zsh completions** for bun, uv, rustup, cargo and pip, in
  [`completions.toml`](completions.toml).
- **Shared `vars.run_bun` helper** (`mise.toml`): runs a package's Bun
  TypeScript script in the repository context with mise's Bun canary, used by
  hooks across `macos-desktop`, `rex`, `shell`, `xcode`, and `xdg`.
- **A `post-tools` hook** that installs the repository's Bun workspace once,
  since every package's bootstrap scripts need it. It runs the workspace's
  `[deps.bun]` provider through `mise exec github:oven-sh/bun` rather than
  `mise deps install`, which would install the repository's whole toolchain.

`mise install --force github:oven-sh/bun` takes the newest canary; mise
otherwise keeps the build it installed.
