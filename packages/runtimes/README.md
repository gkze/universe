# runtimes

Language runtimes and toolchains: [Bun](https://bun.sh) (which runs this repository's
TypeScript), Python with [uv](https://docs.astral.sh/uv/), [Rust](https://www.rust-lang.org), and Perl, Ruby and Tcl in place of the
OS's old copies.

## What it provides

- **Tools:** Bun canary (the rolling, attestation-verified release), [pnpm](https://pnpm.io) (for
  repositories that still use it), Python, uv, Rust stable with nightly beside
  it, Perl (`relocatable-perl`), Ruby ([mise](https://mise.jdx.dev)'s
  precompiled builds) and Tcl ([conda-forge](https://conda-forge.org)). Rust
  carries mise's `mr_boxington` option, so plain `cargo` builds restore
  compiler outputs from [mbx](https://crates.io/crates/mbx)'s shared store;
  `mr-boxington` is its own independently versioned tool beside it.
- **Environment** ([`files/environment.d/20-runtimes.conf`](files/environment.d/20-runtimes.conf)):
  the runtimes' homes and caches under [XDG](https://specifications.freedesktop.org/basedir-spec/latest/),
  placing `RUSTUP_HOME` and `CARGO_HOME` on [`build-volume`](../build-volume)'s
  `BUILD_VOLUME` when present. `PNPM_HOME` keeps pnpm's global directory under
  XDG as well, and [`shell`](../shell)'s PATH list
  ([`path.zsh`](../shell/files/path.zsh)) puts its `bin` on `PATH`, which pnpm
  requires before it runs any `-g` command.
- **Global Bun config** ([`files/bunfig.toml`](files/bunfig.toml), linked
  as `~/.config/.bunfig.toml`): the isolated linker for every install, so no
  project resolves an undeclared dependency through hoisting. A project's own
  `bunfig.toml` still overrides it key by key, as opencode's
  `linker = "hoisted"` does.
- **Zsh completions** for runtimes and package managers in
  [`completions.toml`](completions.toml).
- **Shared `vars.run_bun` helper** ([`mise.toml`](mise.toml)): runs a package's Bun
  TypeScript script with the repository's pinned Bun release, used by
  hooks across [build-volume](../build-volume), [macos-desktop](../macos-desktop),
  [rex](../rex), [shell](../shell), [xcode](../xcode), and [xdg](../xdg).
- **A `post-tools` hook** that installs the repository's Bun workspace once,
  since every package's bootstrap scripts need it. It runs the workspace's
  `[deps.bun]` provider through `mise exec github:oven-sh/bun` rather than
  `mise deps install`, which would install the repository's whole toolchain.

`mise install --force github:oven-sh/bun` takes the newest canary; mise
otherwise keeps the build it installed.
