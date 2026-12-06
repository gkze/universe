# Architecture

How the pieces of universe fit together and depend on each other. See
[philosophy.md](philosophy.md) for why it's shaped this way and
[gotchas.md](gotchas.md) for the surprising parts.

- [Repository layout](#repository-layout)
- [How configuration composes](#how-configuration-composes)
- [Bootstrap order and dependencies](#bootstrap-order-and-dependencies)
- [Environment and PATH](#environment-and-path)
- [Build graph](#build-graph)
- [Quality gates](#quality-gates)
- [Supply chain](#supply-chain)
- [Identity and trust](#identity-and-trust)

## Repository layout

```text
apps/                     executable entrypoints; flat <kind>-<name>
  device-zeus/
    mise-config/          becomes ~/.config/mise (symlink)
      config.toml         global-only settings, MDM-owned app list
      conf.d/             relative symlinks to its user and packages
      mise.lock           device lockfile
  user-gkze/              one person: git identity and signing, SSH client
                          key, Zed settings, Dock, fonts, OpenCode from a
                          personal fork
    identity/             OpenPGP policy, ceremony and operations runbooks
packages/                 reusable, person-neutral features: each holds
                          everything one feature needs (AGENTS.md)
  xdg/                    XDG layering; guard for $HOME and ~/.local/bin
  shell/                  zsh, PATH (and its path-env agent), Sheldon,
                          Atuin, zoxide, fzf; writes every package's zsh
                          completions (scripts/zsh-completions.ts) and links
                          mise's tools' man pages (scripts/man-pages.ts)
  cli-tools/              ripgrep, fd, bat, dust, sd, jq, ast-grep, eza,
                          Topgrade, rclone, gcloud
  gnu-userland/           GNU coreutils, findutils, sed, make, … (conda-forge)
  unix-userland/          the other OS tools: SQLite, tcsh, libarchive, libxml2,
                          OpenLDAP, … (conda-forge)
  runtimes/               Bun, Python, uv, Rust, Perl, Ruby, Tcl; installs
                          the Bun workspace
  git/                    git, gh, the 1git GUI, the person-neutral git config
  ssh/                    OpenSSH, client config, pinned host keys
  secrets/                Infisical, 1Password
  starship/               the prompt, one config per Catppuccin flavor
  catppuccin/             the Latte/Frappé switch every tool's colors
                          follow: the catppuccin-flavor agent and its script
  coding-agents/          agent CLIs (Codex, Claude Code, Pi, …) and apps
  openpgp-card/           Sequoia, card tools, oct-git, card-backed SSH agent
  sequoia-secure-enclave/ (macOS) Apple Secure Enclave P-256 signing library
                          and sq-secure-enclave tool for Sequoia PGP
  skills/                 reusable Agent Skills (packages/skills/files/skills/)
                          and STE checker
  neovim/                 Neovim, rocks.nvim, Tree-sitter and ~/.config/nvim
  rex/                    (macOS) Rex: the app, config, and themes, selected
                          through rex-sdk (the gkze/rex-sdk fork)
  zed/                    (macOS) Zed Nightly and its CLI
  zed-efm/                a Zed extension that runs efm-langserver, for
                          linters with no language server (a dev
                          extension, compiled by Zed)
  mise-apple-sdk/         (macOS) the "apple-sdk" mise backend plugin:
                          "apple-sdk:macos" provisions pinned Apple macOS SDKs
                          (MacOSX*.sdk) from Apple's public Software Update
                          catalog without sudo and exports SDKROOT
  mise-zed/               (macOS) the "zed" mise package-manager plugin:
                          "zed:<channel>" installs a Zed channel once,
                          verified, and leaves updates to Zed
  mise-sparkle/           (macOS) the "sparkle" mise backend plugin:
                          "sparkle:<app>" tools install apps from their
                          Sparkle appcasts, verified, with mise as their
                          updater (Town, 1git, Clearly, Nimbus)
  mise-zoom/              (macOS) the "zoom" mise package-manager plugin:
                          "zoom:workplace" installs Zoom from the app bundle
                          inside its installer package, verified, with
                          Zoom's own updater registered
  macos-desktop/          (macOS) system defaults, Caps Lock, hostname,
                          everyday GUI apps
  display-notify/         (macOS) Swift 6 CoreGraphics external display
                          watcher (like dark-notify, for displays)
  macos-tcc/              (macOS) Swift 6 library-first TCC privacy-list
                          auditor (TCCAuditCore) and tcctool CLI
  xcode/                  (macOS) Xcode from the App Store, selected and
                          set up for command-line builds, with the iOS
                          platform
  effect-bun/             what every Effect program here shares: run a
                          command as the program, subprocesses, atomic file
                          replacement, Effect tests under bun test
  oxlint-effect/          prototype: Oxlint's native linter in-process as
                          an Effect API, a napi-rs Node-API module (Rust
                          and its generated loader and types side by
                          side in src/)
  oxlint-plugin-universe/ the repository's own Oxlint rules (universe/…),
                          an Oxlint JS plugin
docs/                     these documents
mise.toml, mise.lock      repo tooling (formatters, linters, type stubs)
.config/                  quality gates (hk.pkl) and tool/linter configs
package.json, bun.lock,   TypeScript: Effect, Bun settings; Bun workspaces
bunfig.toml, tsconfig.json  are declared here, at the root, and nowhere else
AGENTS.md                 the standing rules (canonical)
```

## How configuration composes

```mermaid
flowchart LR
  home["~/.config/mise<br/>(symlink)"] --> dev["apps/device-zeus/mise-config"]
  dev --> cfg["config.toml<br/>global-only settings"]
  dev --> confd["conf.d/"]
  confd -->|symlink| cross["cross-platform features<br/>xdg, shell, git, ssh, …"]
  confd -->|symlink| mac["macOS-only features<br/>rex, zed, macos-desktop, …"]
  confd -->|symlink: user| user["apps/user-gkze"]
  repo["universe repo root<br/>mise.toml: repo tooling only"]

  classDef device fill:#EEEDFE,stroke:#534AB7,color:#3C3489
  classDef pkg fill:#E1F5EE,stroke:#0F6E56,color:#085041
  classDef person fill:#FAEEDA,stroke:#854F0B,color:#633806
  class dev,cfg,confd device
  class cross,mac pkg
  class user person
```

Each package is one feature and holds everything that feature needs, so a
change to it touches one directory. A cross-platform package keeps its macOS
pieces in sections only macOS applies (the `catppuccin-flavor` and `path-env`
LaunchAgents) or behind `os` keys (casks, `macos-app:` entries); a feature
that exists only on macOS is its own package. A Linux device links only the
cross-platform ones.

[mise](https://mise.jdx.dev) merges every `conf.d` fragment natively, tables included: the user app
adds the Dock's apps next to [`packages/macos-desktop`](../packages/macos-desktop)'s Dock settings. Hooks
for the same phase concatenate in `conf.d` name order; no hook relies on
that order ([shell](../packages/shell)'s completions hook installs the [Bun](https://bun.sh) workspace itself if
[runtimes](../packages/runtimes)' hook hasn't yet). A device names
its user by linking that user app as `conf.d/user`. Packages hold nothing about
a person; where a package's file needs one, it reads a file the user app
links (`~/.config/git/user`, included last by the git config;
`~/.ssh/config.d/user`, included first by the SSH config).

The repo root's [`mise.toml`](../mise.toml) is project config: it only applies inside the
repo and holds the repo's own tooling, never machine state. Global-only
settings (paranoid mode, trusted paths, release-age exceptions, the GitHub
token command) live only in the device's [`config.toml`](../apps/device-zeus/mise-config/config.toml).

## Bootstrap order and dependencies

`mise bootstrap` runs fixed phases. The edges below are the real dependencies
between this repo's pieces, which is why the phase order matters.

```mermaid
flowchart TD
  firstrun["first run (README)<br/>CLT, mise, clone,<br/>zed/zoom plugins, gh login"]
  plugins["plugins<br/>bootstrap.plugins: zed, zoom<br/>(already linked)"]
  prepkgs["pre-packages hook<br/>hostname zeus (sudo);<br/>Bun and its workspace"]
  pkgs["packages<br/>brew-cask &amp; macos-app<br/>(see package mise.toml)"]
  postpkgs["post-packages hook<br/>Xcode: select, license,<br/>first&nbsp;launch&nbsp;(sudo);<br/>iOS&nbsp;platform"]
  repos["repos<br/>catppuccin/starship, fzf,<br/>ghostty, xcode (pinned commits)"]
  predot["pre-dotfiles hook<br/>zed:nightly (Zed Nightly.app)"]
  dot["dotfiles<br/>shell, git, ssh, editors, Starship<br/>environment.d, fonts"]
  postdot["post-dotfiles hook<br/>rex config reload"]
  defaults["macos defaults<br/>Dock, Finder, keyboard,<br/>trackpad, tiling, zoom,<br/>fonts"]
  postdef["post-defaults hook<br/>activateSettings -u, killall Dock,<br/>zoom notification"]
  launchd["launchd agents<br/>xdg-env, path-env,<br/>capslock-escape,<br/>ssh-agent"]
  tools["tools<br/>bun canary, gh, sq, oct, ..."]
  posttools["post-tools hook<br/>sheldon lock, Bun workspace,<br/>display-notify,&nbsp;tcctool,&nbsp;power,<br/>man&nbsp;pages,&nbsp;completions"]
  plugpkgs["plugin packages<br/>zed:nightly (already installed),<br/>zoom:workplace"]
  task["tasks.bootstrap<br/>$HOME and ~/.local/bin guard"]
  final["final hook<br/>App themes (Rex, Devin, DataGrip)"]

  firstrun --> plugins --> prepkgs --> pkgs --> postpkgs --> repos
  repos --> predot --> dot
  dot --> postdot --> defaults --> postdef --> launchd --> tools
  tools --> posttools --> plugpkgs --> task --> final

  firstrun -.->|gh token for GitHub lookups| prepkgs
  pkgs -.->|Rex.app provides the rex CLI| dot
  predot -.->|Zed's CLI| dot
  predot -.->|Zed Nightly in the Dock| defaults
  repos -.->|Starship palettes, fzf colors| dot
  defaults -.->|Rex Remote Control| final
  dot -.->|environment.zsh| launchd
  dot -.->|path.zsh| launchd
  tools -.->|agent binary| launchd
  tools -.->|sheldon binary| posttools
```

Dashed edges are data dependencies. Two would point backwards in mise's phase
order, so this repo moves them forwards. mise installs plugin packages after
tools, but the dotfiles link [Zed](https://zed.dev)'s CLI and the Dock pins it, and both refuse
a missing app, so [`packages/zed`](../packages/zed) installs it (through
[`packages/mise-zed`](../packages/mise-zed)'s plugin) from a pre-dotfiles hook.
Nothing else needs [Zoom](https://www.zoom.com/) (declared by
[`packages/macos-desktop`](../packages/macos-desktop), installed by
[`packages/mise-zoom`](../packages/mise-zoom)'s plugin), so it installs in the
plugin packages phase. The
hostname hook runs a Bun script before `tools`, so it names Bun to `mise exec`
in the repository, which installs Bun and runs the workspace's `[deps.bun]`
provider first. Every hook that runs a Bun script does the same, naming Bun so
mise doesn't install the repository's whole toolchain.

One more points backwards and is left alone: the SSH agent's LaunchAgent loads
before `tools` has built the agent binary. On a fresh machine it settles because
launchd keeps retrying it (`keep_alive`).

## Environment and PATH

One source of truth per concern, loaded the same way in every context:

| Concern           | Source                                                                                                                                                                                                                                                                                                                        | Loaded by                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Session variables | `~/.config/environment.d/*.conf` (systemd format, one file per package)                                                                                                                                                                                                                                                       | `~/.zshenv` via `environment.zsh` in every zsh; the `xdg-env` LaunchAgent publishes them to launchd for GUI apps; systemd reads the directory natively on Linux                                                                                                                                                                                                                                                                                |
| PATH              | `~/.config/zsh/path.zsh`                                                                                                                                                                                                                                                                                                      | `~/.zshenv` (all shells), `.zprofile` (after macOS `path_helper`), the `path-env` LaunchAgent (GUI apps)                                                                                                                                                                                                                                                                                                                                       |
| Tool activation   | `mise activate zsh`                                                                                                                                                                                                                                                                                                           | `.zshrc`, interactive shells only, deferred until after the first prompt (shims cover the gap)                                                                                                                                                                                                                                                                                                                                                 |
| Zsh completions   | A `completions.toml` beside each package's `mise.toml` (also in every app, and the repo root's [`completions.toml`](../completions.toml), which the device includes): per command, a file the tool ships or a command that prints it                                                                                          | [`packages/shell/scripts/zsh-completions.ts`](../packages/shell/scripts/zsh-completions.ts) writes them to `$XDG_CACHE_HOME/zsh/completions`, first on `fpath`; it runs from the shell package's `post-tools` bootstrap hook, and `.zshrc` reruns it in the background when a `completions.toml` or `mise.lock` it read has changed                                                                                                            |
| Man pages         | Nothing declared: for each command a mise tool puts on `PATH`, the page its tool ships (a `man/man<N>/` tree or loose, like `doc/rg.1`), one another tool supplies ([eza](https://eza.rocks)'s man archive), an alias's, one [help2man](https://www.gnu.org/software/help2man/) writes from `--help`, or its parent command's | [`packages/shell/scripts/man-pages.ts`](../packages/shell/scripts/man-pages.ts) links them into `$XDG_CACHE_HOME/man`, first on `MANPATH` (set in the shell package's environment file; its trailing `:` keeps `man`'s own search path after it, and `.zprofile` undoes `path_helper` moving the system's ahead); it runs from the same `post-tools` hook, and `.zshrc` reruns it in the background when a `mise.lock` or `conf.d` has changed |

`~/.zshenv` is the only zsh file in `$HOME`; it sets `ZDOTDIR` and loads the
rest. The same file is linked at `$ZDOTDIR/.zshenv`, because a zsh that
inherits `ZDOTDIR` reads that path and skips `~/.zshenv`.
[`packages/shell/files/path.md`](../packages/shell/files/path.md) diagrams every
way a process can start.

## Build graph

Most tools are upstream binaries. These are the ones with real build or wiring
dependencies.

```mermaid
flowchart LR
  subgraph conda["conda-forge via mise"]
    ossl["openssl 4.1.0<br/>(pinned exactly)"]
    capnp["capnproto"]
  end
  rust["rust stable + nightly"]
  sq["cargo: sequoia-sq<br/>crypto-openssl backend"]
  ossl -->|OPENSSL_DIR + rpath| sq
  capnp -->|capnp on PATH| sq
  rust --> sq

  forkagent["github.com/gkze/openpgp-card-ssh-agent<br/>fix/kdf-pin-verification"]
  forkgit["github.com/gkze/oct-git<br/>fix/kdf-pin-verification"]
  agent["cargo: openpgp-card-ssh-agent<br/>pinned rev 5b1ea5c"]
  octgit["cargo: oct-git<br/>pinned rev 2832af4"]
  forkagent --> agent
  forkgit --> octgit
  rust --> agent
  rust --> octgit

  types["http: mise-plugin-types<br/>template commit 21aa0ff + sha256"]
  addon["types/package-manager.lua<br/>+ module bindings"]
  emmy["emmylua_check"]
  types --> emmy
  addon --> emmy

  buncanary["github: oven-sh/bun@canary"]
  effect["effect 4.1.5"]
  oxc["npm: oxfmt · oxlint · tsrs"]
  tsc["oxfmt · oxlint · tsrs --noEmit · bun test"]
  buncanary --> tsc
  oxc --> tsc
  effect --> tsc

  oxcgit["github.com/oxc-project/oxc<br/>oxlint_v1.94.0 commit"]
  napi["npm: @napi-rs/cli"]
  native["oxlint-effect Node-API module<br/>+ generated native.js / native.d.ts"]
  oxcgit --> native
  rust --> native
  napi --> native
  native --> tsc
```

The Rust crates ([`oxlint-effect`](../packages/oxlint-effect),
[`sequoia-secure-enclave`](../packages/sequoia-secure-enclave),
[`zed-efm`](../packages/zed-efm)) are one Cargo workspace
([`Cargo.toml`](../Cargo.toml) at the root: one [`Cargo.lock`](../Cargo.lock),
one [`deny.toml`](../.config/deny.toml), one `target/`, lint levels declared
once). Each language's own builder does the building: Cargo for Rust, Bun for
TypeScript, SwiftPM for Swift; mise installs the toolchains and runs the few
tasks (`oxlint-effect:build`).

## Quality gates

[hk](https://hk.jdx.dev) runs one shared step list
([`.config/hk.pkl`](../.config/hk.pkl)) for `hk check`, `hk fix`, and
`pre-commit`, plus git hooks:

- **pre-commit:** fast shared steps in `fix` mode on staged changes, with
  [gitleaks](https://gitleaks.io) scanning staged content.
- **commit-msg:** [Conventional Commits](https://www.conventionalcommits.org) (`check-conventional-commit`).
- **pre-push:** full-history `gitleaks`, then `hk check --all --slow`.

Every tool runs at its strictest setting: every rule category on and warnings
failing. A rule is off or relaxed only where it contradicts another enabled
rule or the platform, with the reason next to the exception in that tool's
config.

| Format                                                            | Formatter                                                    | Linter or closest check                                                                                                                                                                                                                                                                                                             | Tests (`--slow`)                                                                                                                                                                               | Language server                                                                                                                          |
| ----------------------------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Hygiene                                                           |                                                              | trailing whitespace, newlines, line endings, symlinks, case conflicts, large files, shebangs, private keys, [editorconfig-checker](https://github.com/editorconfig-checker/editorconfig-checker)                                                                                                                                    |                                                                                                                                                                                                |                                                                                                                                          |
| Secrets                                                           |                                                              | [gitleaks](https://gitleaks.io); `private-emails`                                                                                                                                                                                                                                                                                   |                                                                                                                                                                                                |                                                                                                                                          |
| Prose                                                             |                                                              | [typos](https://github.com/crate-ci/typos)                                                                                                                                                                                                                                                                                          |                                                                                                                                                                                                | [typos-lsp](https://github.com/tekumara/typos-lsp)                                                                                       |
| TOML                                                              | [tombi](https://tombi-toml.github.io/tombi/)                 | tombi (strict schemas: unknown keys fail; every rule an error)                                                                                                                                                                                                                                                                      |                                                                                                                                                                                                | tombi                                                                                                                                    |
| Shell (sh, bash)                                                  | [shfmt](https://github.com/mvdan/sh)                         | [shellcheck](https://www.shellcheck.net)                                                                                                                                                                                                                                                                                            |                                                                                                                                                                                                | [bash-language-server](https://github.com/bash-lsp/bash-language-server) (ShellCheck)                                                    |
| zsh                                                               | shfmt                                                        | `zsh -n` (no linter exists)                                                                                                                                                                                                                                                                                                         |                                                                                                                                                                                                | none supports zsh                                                                                                                        |
| environment.d                                                     |                                                              | `zsh -n` plus a KEY=VALUE line check                                                                                                                                                                                                                                                                                                |                                                                                                                                                                                                |                                                                                                                                          |
| Markdown                                                          | [rumdl](https://github.com/rvben/rumdl)                      | rumdl (every rule, opt-in ones included); [lychee](https://lychee.cli.rs) link check (2xx only, fragments; `--slow`)                                                                                                                                                                                                                |                                                                                                                                                                                                | rumdl                                                                                                                                    |
| [Agent Skills](https://agentskills.io) (`SKILL.md`)               | rumdl                                                        | [agnix](https://github.com/agent-sh/agnix) (`--strict`)                                                                                                                                                                                                                                                                             |                                                                                                                                                                                                | agnix-lsp (Neovim); efm (Zed)                                                                                                            |
| [Mermaid](https://mermaid.js.org) (in Markdown)                   |                                                              | [`mmdc`](https://github.com/mermaid-js/mermaid-cli) renders every diagram (no linter exists)                                                                                                                                                                                                                                        |                                                                                                                                                                                                |                                                                                                                                          |
| [Pkl](https://pkl-lang.org)                                       | pkl format                                                   | `pkl eval` (no linter exists)                                                                                                                                                                                                                                                                                                       |                                                                                                                                                                                                | [pkl-lsp](https://github.com/apple/pkl-lsp) (on Java)                                                                                    |
| Lua 5.1                                                           | [stylua](https://github.com/JohnnyMorganz/StyLua)            | [selene](https://kampfkarren.github.io/selene/) (every lint an error); [EmmyLua](https://github.com/EmmyLuaLs/emmylua-analyzer-rust) type check (every diagnostic, strict mode, all as errors); Rex's own config check                                                                                                              | [LuaUnit](https://github.com/bluebird75/luaunit) under [LuaJIT](https://luajit.org)                                                                                                            | EmmyLua                                                                                                                                  |
| Lua in [Neovim](https://neovim.io)                                | stylua                                                       | selene and EmmyLua as above (Neovim's runtime annotations as a library)                                                                                                                                                                                                                                                             | LuaUnit inside Neovim (`nvim -l`): formatting, sidebars, status column and Tree-sitter text object coverage                                                                                    | EmmyLua                                                                                                                                  |
| [Tree-sitter](https://tree-sitter.github.io/tree-sitter/) queries | [ts_query_ls](https://github.com/ribru17/ts_query_ls) format | ts_query_ls check (every node, field, capture, predicate and directive against the installed parsers; captures and predicates allowlisted in [`.tsqueryrc.json`](../.tsqueryrc.json))                                                                                                                                               |                                                                                                                                                                                                | ts_query_ls                                                                                                                              |
| YAML                                                              | [yamlfmt](https://github.com/google/yamlfmt) (keeps `---`)   | [yamllint](https://yamllint.readthedocs.io) (strict; every rule, key ordering included); [v8r](https://github.com/chris48s/v8r) schemas                                                                                                                                                                                             |                                                                                                                                                                                                | [yaml-language-server](https://github.com/redhat-developer/yaml-language-server)                                                         |
| JSON, JSONC                                                       | [Oxfmt](https://oxc.rs/docs/guide/usage/formatter)           | v8r validates each file against its [SchemaStore](https://www.schemastore.org) or [`.config/v8rrc.yml`](../.config/v8rrc.yml) schema                                                                                                                                                                                                |                                                                                                                                                                                                | [vscode-json-language-server](https://github.com/hrsh7th/vscode-langservers-extracted) (`$schema`)                                       |
| JSON Schema (`*.schema.json`)                                     | Oxfmt                                                        | [`jsonschema`](https://github.com/sourcemeta/jsonschema) metaschema and `jsonschema lint` (Sourcemeta)                                                                                                                                                                                                                              |                                                                                                                                                                                                |                                                                                                                                          |
| [Rust](https://www.rust-lang.org)                                 | rustfmt                                                      | Clippy over the workspace (pedantic, nursery, cargo and chosen restriction lints; `-D warnings`; `--slow`); [cargo-deny](https://embarkstudios.github.io/cargo-deny/) (advisories, licenses, bans, sources; `--slow`)                                                                                                               | `cargo test --workspace`                                                                                                                                                                       | [rust-analyzer](https://rust-analyzer.github.io)                                                                                         |
| [Swift](https://www.swift.org)                                    | [swift-format](https://github.com/swiftlang/swift-format)    | `swift format lint --strict`; [SwiftLint](https://github.com/realm/SwiftLint) ([`.config/swiftlint.yml`](../.config/swiftlint.yml)); Swift 6 compiler (`-warnings-as-errors`)                                                                                                                                                       | `swift test` ([`packages/display-notify`](../packages/display-notify), [`packages/macos-tcc`](../packages/macos-tcc), [`packages/sequoia-secure-enclave`](../packages/sequoia-secure-enclave)) | [sourcekit-lsp](https://github.com/swiftlang/sourcekit-lsp); efm (Zed) / [nvim-lint](https://github.com/mfussenegger/nvim-lint) (Neovim) |
| TypeScript, JavaScript                                            | Oxfmt                                                        | [Oxlint](https://oxc.rs/docs/guide/usage/linter) (every stable category; type-aware; bans relative imports and extensions in `#` imports); [`tsrs`](https://github.com/oxc-project/tsrs) `--noEmit --fast` (project-wide); [Knip](https://knip.dev) (unused code and dependencies, twice: everything, then `--production --strict`) | `bun test`; `node --test` for [`oxlint-plugin-universe`](../packages/oxlint-plugin-universe)                                                                                                   | tsrs (TypeScript 7 in Rust); Oxlint and Oxfmt servers                                                                                    |
| Lockfiles                                                         |                                                              | [osv-scanner](https://google.github.io/osv-scanner/) (known vulnerabilities in [`bun.lock`](../bun.lock), [`Cargo.lock`](../Cargo.lock); `--slow`)                                                                                                                                                                                  |                                                                                                                                                                                                |                                                                                                                                          |
| Tera (mise dotfile templates)                                     |                                                              | `mise dot diff` renders every template (no Tera linter exists)                                                                                                                                                                                                                                                                      |                                                                                                                                                                                                |                                                                                                                                          |
| git config                                                        |                                                              | `git config -f --list` parse check                                                                                                                                                                                                                                                                                                  |                                                                                                                                                                                                |                                                                                                                                          |
| SSH config, known_hosts                                           |                                                              | `ssh -G`, `ssh-keygen -l` parse checks                                                                                                                                                                                                                                                                                              |                                                                                                                                                                                                |                                                                                                                                          |
| Installed tooling                                                 |                                                              | `sq version` launches it, so dyld resolves the OpenSSL it links by rpath (`--slow`)                                                                                                                                                                                                                                                 |                                                                                                                                                                                                |                                                                                                                                          |

Generated lock material (`.mise/locks/` and a device's `locks/`) is excluded
from every step: [`mise.lock`](../mise.lock) pins each directory by digest, so no fixer may
rewrite it.

Repo tasks: `mise run setup` (fresh checkout: `mise install --locked`,
`mise deps`, `oxlint-effect:build`, and `hk install`), `mise run lint`
(`hk check --all`), `mise run fix`, and `mise run check` (adds slow checks such
as tests; what pre-push runs).

Tests live next to what they test: `*.test.ts` for Bun,
`packages/<name>/tests/*.rs` for Rust, and
`packages/<name>/tests/*_test.lua` for Lua (run with the package's `lib/` on
the module path, as mise loads it).

Editors use the same tools, each through its own idiom, and format on save
with the formatter hk runs. [`.zed/settings.json`](../.zed/settings.json) (Zed) and [`.nvim.lua`](../.nvim.lua)
(Neovim, through exrc) point every language server and formatter at mise's
copy by command name, so neither downloads its own. A linter with no language
server of its own (selene, yamllint, SwiftLint, `zsh -n`, editorconfig-checker
for git and SSH config) reaches Zed through
[efm-langserver](https://github.com/mattn/efm-langserver)
([`.config/efm-langserver.yaml`](../.config/efm-langserver.yaml), registered by
[`packages/zed-efm`](../packages/zed-efm)) and Neovim through nvim-lint. The Zed
extensions that register the servers are listed in the user settings
([`apps/user-gkze/files/zed/settings.json`](../apps/user-gkze/files/zed/settings.json)),
because Zed installs extensions only from there; [`zed-efm`](../packages/zed-efm),
not in Zed's registry, is installed once as a dev extension.

Left to hk: checks across the whole project or the network (tsrs's project
check also runs in its server; Knip, Clippy's `-D warnings` build, tests,
cargo-deny, osv-scanner, lychee, `mise dot diff`, Mermaid rendering, the
private-email and secret scans), and v8r for files whose schema is only in
[`.config/v8rrc.yml`](../.config/v8rrc.yml)'s catalog (editors' servers find
schemas through `$schema` and SchemaStore).

## Supply chain

How each trust tier is pinned and verified. Per-app Team IDs, bundle IDs, and
release-age exceptions live beside each entry in [`config.toml`](../apps/device-zeus/mise-config/config.toml) and each
package's `mise.toml`.

| Tier / mechanism                                                                                                  | Pinning                                                                                                                                                                                   | Verification                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| mise tools (most)                                                                                                 | `latest`, locked in `mise.lock`                                                                                                                                                           | Checksums and attestations; `paranoid = true`; 24-hour release age (exceptions in [`config.toml`](../apps/device-zeus/mise-config/config.toml), e.g., Bun canary, Pi, Rust, uv) |
| [1Password](https://1password.com) CLI (`op`)                                                                     | Exact version via `aqua:1password/cli` (zips aren't GitHub releases, so aqua can't list versions); bumped by hand                                                                         | Checksums in `mise.lock`; Developer ID AgileBits (`2BUA8C4S2C`), notarized                                                                                                      |
| [OpenSSL](https://www.openssl.org)                                                                                | Exact `vars.openssl_version` (`sq` loads it by rpath at runtime)                                                                                                                          | [conda-forge](https://conda-forge.org)                                                                                                                                          |
| Card tools (`openpgp-card-ssh-agent`, `oct-git`)                                                                  | Fork commits on GitHub                                                                                                                                                                    | Built from source; `cargo.binstall = false` everywhere                                                                                                                          |
| Bun                                                                                                               | Rolling `canary` tag (not pinnable)                                                                                                                                                       | GitHub artifact attestation                                                                                                                                                     |
| Vendored / HTTP assets (`mise-plugin-types`, LuaUnit, [distilled](https://github.com/dmmulroy/distilled-lua))     | Release/commit URL and SHA-256 in `mise.lock`; `distilled-vendor` hk step enforces byte identity for [`mise-sparkle`](../packages/mise-sparkle)                                           | Checked by mise and hk                                                                                                                                                          |
| [Sparkle](https://sparkle-project.org) apps (`sparkle:` plugin)                                                   | `latest` from each app's Sparkle appcast, version in `mise.lock`; 24-hour release age; app's own updater disabled                                                                         | Sparkle EdDSA signature (OpenSSL 3), code signature, notarized Developer ID + Team ID (or pinned leaf `certificate`), bundle ID                                                 |
| [Homebrew](https://brew.sh) casks (`brew-cask:`)                                                                  | Installed once to `~/Applications`; apps update themselves                                                                                                                                | Team ID and bundle ID recorded beside each entry in `mise.toml`                                                                                                                 |
| Hash-pinned macOS apps (`macos-app:`, e.g., Rex, Capy, Omnigent)                                                  | Exact version, release URL, and SHA-256 in package `mise.toml`; apps update themselves (or bumped by hand)                                                                                | SHA-256 checked by mise; notarized Developer ID, Team ID, and bundle ID recorded beside each entry                                                                              |
| User-fork prereleases (`OpenCode Dev` in [`apps/user-gkze`](../apps/user-gkze))                                   | CLI: `latest` fork prerelease in `mise.lock`; app: version, URL, and SHA-256                                                                                                              | Asset digests (`SHA256SUMS`); app is ad-hoc signed (not notarized), documented exception                                                                                        |
| Zed Nightly (`zed:` plugin) and Zoom (`zoom:` plugin)                                                             | Latest from vendor endpoint (no published checksums); apps manage their own updates                                                                                                       | Notarized Developer ID, Team ID, and bundle ID checked before install (Zoom's `.pkg` installer never runs)                                                                      |
| npm packages & [`rex-sdk`](https://github.com/gkze/rex-sdk) fork                                                  | Exact versions / commit SHA in `bun.lock`, isolated linker                                                                                                                                | `minimumReleaseAge = 86400`; [Effect](https://effect.website) carries SLSA provenance                                                                                           |
| Rust crates (`Cargo.lock`, including [Oxc](https://oxc.rs) commit pin)                                            | `Cargo.lock`; `oxc_linter` pinned to an `oxlint_v*` commit ([`packages/oxlint-effect`](../packages/oxlint-effect) pins matching `oxlint` npm types)                                       | Built from source; `cargo-deny` and `osv-scanner`                                                                                                                               |
| [Catppuccin](https://catppuccin.com) themes (`[bootstrap.repos]`) & [Sheldon](https://sheldon.cli.rs) zsh plugins | Full commit SHAs (`ref` / `rev`); bumped by hand                                                                                                                                          | Git object IDs                                                                                                                                                                  |
| Neovim plugins ([`rocks.toml`](../packages/neovim/files/nvim/rocks.toml)) & LuaJIT                                | Exact versions or commit SHAs (`rocks-git.nvim`) in `rocks.toml`; LuaJIT from conda-forge                                                                                                 | HTTPS from [luarocks.org](https://luarocks.org) / [rocks.nvim](https://github.com/nvim-neorocks/rocks.nvim) (no checksums); git object IDs for git plugins                      |
| Licensed fonts & SSH host keys                                                                                    | Fonts outside git (SHA-256s in [`apps/user-gkze/fonts/`](../apps/user-gkze/fonts)); GitHub SSH host keys in [`packages/ssh/files/ssh/known_hosts`](../packages/ssh/files/ssh/known_hosts) | Font hashes recorded by hand; SSH host keys fetched from `api.github.com/meta` over HTTPS                                                                                       |

## Identity and trust

```mermaid
flowchart TD
  primary["Primary key [C] Ed25519<br/>OFFLINE, no expiry"]
  backup["3 exFAT drives<br/>password-encrypted backup"]
  yubikeys["YubiKeys (1 or more)<br/>[S] [E] [A] subkeys<br/>KDF on, touch Cached"]
  enclave["Mac Secure Enclave (optional)<br/>NIST P-256 [S] fallback<br/>Touch ID"]
  order["card-order preference<br/>(~/.config/openpgp-card/card-order)"]
  agent["openpgp-card-ssh-agent<br/>(fork, LaunchAgent)"]
  octgit["oct-git<br/>(fork, gpg.program)"]
  gh["GitHub: SSH auth +<br/>Verified commits"]
  kos["keys.openpgp.org<br/>verified emails"]

  primary --> yubikeys
  primary --> enclave
  primary -.->|kept on| backup
  order -.-> agent & octgit
  yubikeys --> agent -->|ssh| gh
  yubikeys --> octgit -->|signed commits| gh
  enclave -.->|fallback when no card| octgit
  primary -.->|public certificate| kos
```

- **Person-specific identity docs ([user-gkze](../apps/user-gkze)):**
  [README.md](../apps/user-gkze/identity/README.md) (authoritative key and
  hardware inventory), [POLICY.md](../apps/user-gkze/identity/POLICY.md),
  [CEREMONY.md](../apps/user-gkze/identity/CEREMONY.md),
  [OPERATIONS.md](../apps/user-gkze/identity/OPERATIONS.md), and
  [SECURE-ENCLAVE.md](../apps/user-gkze/identity/SECURE-ENCLAVE.md).
- **Git:** `useConfigOnly`, commits and tags signed through `oct-git`, and an
  `includeIf` profile per GitHub org.
- **SSH:** trust on first use for new hosts (`accept-new`, hashed local
  entries), GitHub's keys pinned in a read-only repo file, the card as the only
  client key, and the weakest algorithms subtracted from OpenSSH's defaults.
