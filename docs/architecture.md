# Architecture

How the pieces of universe fit together and depend on each other. See
[philosophy.md](philosophy.md) for why it's shaped this way and
[gotchas.md](gotchas.md) for the surprising parts.

<!-- TOC -->

- [Repository layout](#repository-layout)
- [How configuration composes](#how-configuration-composes)
- [Bootstrap order and dependencies](#bootstrap-order-and-dependencies)
- [Environment and PATH](#environment-and-path)
- [Build graph](#build-graph)
- [Quality gates](#quality-gates)
  - [Formal verification](#formal-verification)
- [Supply chain](#supply-chain)
- [Identity and trust](#identity-and-trust)

<!-- /TOC -->

## Repository layout

[Apps](../apps) choose what runs. [Packages](../packages) provide reusable
features. Each lives one directory below its root. Follow a change through
these boundaries to find its owner.

- **Feature behavior** belongs in the package, alongside its tests and
  build recipe. For example, [shell](../packages/shell) owns both shell
  startup and completion generation.
- **Deployment** belongs in an app. A [device](../apps/device-zeus) selects
  features and a [user](../apps/user-gkze) supplies personal settings.
  Packages must work without importing either deployment.
- **Commands** live with their features. The [workspace CLI](../apps/cli-universe)
  exposes them under `universe`.
- **Development tools** come from the [root configuration](../mise.toml).
  The [quality gates](#quality-gates) apply across packages.

The [OpenAPI compiler](../packages/openapi-blood) combines the
[contract reader](../packages/openapi) and [schema projection](../packages/schema-types).
Generated packages depend on [HTTP serialization](../packages/http-serialization).
[Payload validation](../packages/json-schema) runs independently of code
generation. The [Antfly integration test](../packages/antfly/src/generated_tests.blood)
builds a disposable client against the pinned contract.

See the [repository rules](../AGENTS.md#layout) for naming and placement.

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
pieces in sections only macOS applies (such as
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

The shared Mac profile links a [remote inventory](../apps/user-gkze/fleet/mise.toml)
into [`conf.d`](../apps/device-zeus/mise-config/conf.d). Each host excludes
the contents of the dedicated source directory from the upload. This lets
[manual bootstrap](../apps/device-zeus/README.md#reapply-a-peers-profile)
use the target's global configuration even when the sender has unpublished edits.

## Bootstrap order and dependencies

`mise bootstrap` runs fixed phases. The edges below are the real dependencies
between this repo's pieces, which is why the phase order matters.

```mermaid
flowchart TD
  firstrun["first run (README)<br/>CLT, mise, clone,<br/>plugins, gh login"]
  plugins["plugins<br/>bootstrap.plugins: zed, zeron, zoom<br/>(already linked)"]
  prepkgs["pre-packages hook<br/>hostname zeus (sudo);<br/>Bun and its workspace"]
  pkgs["packages<br/>brew-cask &amp; macos-app<br/>(see package mise.toml)"]
  postpkgs["post-packages hook<br/>Xcode: select, license,<br/>first&nbsp;launch&nbsp;(sudo);<br/>iOS&nbsp;platform"]
  repos["repos<br/>catppuccin/starship, fzf,<br/>ghostty, xcode (pinned commits)"]
  predot["pre-dotfiles hooks<br/>sparkle:rex, zed:nightly, zeron:app"]
  dot["dotfiles<br/>shell, git, ssh, editors, Starship<br/>environment.d, fonts"]
  postdot["post-dotfiles hook<br/>rex config reload"]
  defaults["macos defaults<br/>Dock, Finder, keyboard,<br/>trackpad, tiling, zoom,<br/>fonts"]
  postdef["post-defaults hook<br/>activateSettings -u, killall Dock,<br/>zoom notification"]
  launchd["launchd agents<br/>xdg-env, path-env,<br/>capslock-escape,<br/>ssh-agent"]
  tools["tools<br/>bun canary, gh, sq, oct, ..."]
  posttools["post-tools hook<br/>sheldon lock, Bun workspace,<br/>meerkat,&nbsp;tcctool,&nbsp;power,<br/>man&nbsp;pages,&nbsp;completions"]
  plugpkgs["plugin packages<br/>zed:nightly and zeron:app (already installed),<br/>zoom:workplace"]
  task["tasks.bootstrap<br/>$HOME and ~/.local/bin guard"]
  final["final hook<br/>App themes (Rex, Devin, DataGrip)"]

  firstrun --> plugins --> prepkgs --> pkgs --> postpkgs --> repos
  repos --> predot --> dot
  dot --> postdot --> defaults --> postdef --> launchd --> tools
  tools --> posttools --> plugpkgs --> task --> final

  firstrun -.->|gh token for GitHub lookups| prepkgs
  predot -.->|Rex.app provides the rex CLI| dot
  predot -.->|Zed and Zeron CLIs| dot
  predot -.->|Zed Nightly in the Dock| defaults
  repos -.->|Starship palettes, fzf colors| dot
  defaults -.->|Rex Remote Control| final
  dot -.->|environment.zsh| launchd
  dot -.->|path.zsh| launchd
  tools -.->|agent binary| launchd
  tools -.->|sheldon binary| posttools
```

Dashed edges are data dependencies. Some would point backwards in mise's phase
order, so this repo moves them forwards. mise installs plugin packages after
tools, but the dotfiles link [Zed](https://zed.dev)'s CLI and the Dock pins it, and both refuse
a missing app, so [`packages/zed`](../packages/zed) installs it (through
[`packages/mise-zed`](../packages/mise-zed)'s plugin) from a pre-dotfiles hook.
[`packages/zeron`](../packages/zeron) likewise installs [Zeron](https://zeron.sh)
through [`packages/mise-zeron`](../packages/mise-zeron) before linking its CLI.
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

| Concern           | Source                                                                                                                                                                                                                                                                                                                        | Loaded by                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Session variables | `~/.config/environment.d/*.conf` (systemd format, one file per package)                                                                                                                                                                                                                                                       | `~/.zshenv` via `environment.zsh` in every zsh; the `xdg-env` LaunchAgent publishes them to launchd for GUI apps; systemd reads the directory natively on Linux                                                                                                                                                                                                                                                                 |
| PATH              | `~/.config/zsh/path.zsh`                                                                                                                                                                                                                                                                                                      | `~/.zshenv` (all shells), skipping macOS `path_helper`, the `path-env` LaunchAgent (GUI apps)                                                                                                                                                                                                                                                                                                                                   |
| Tool activation   | `mise activate zsh`                                                                                                                                                                                                                                                                                                           | `.zshrc`, interactive shells only, deferred until after the first prompt (shims cover the gap)                                                                                                                                                                                                                                                                                                                                  |
| Zsh completions   | A `completions.toml` beside each package's `mise.toml` (also in every app, and the repo root's [`completions.toml`](../completions.toml), which the device includes): per command, a shipped or package-local file, a generator command or an existing Zsh function                                                           | [`packages/shell/src/ZshCompletions.ts`](../packages/shell/src/ZshCompletions.ts) writes them to `$XDG_CACHE_HOME/zsh/completions`, first on `fpath`; it runs from the shell package's `post-tools` bootstrap hook, and `.zshrc` reruns it in the background when a local completion, `completions.toml` or `mise.lock` it read has changed                                                                                     |
| Man pages         | Nothing declared: for each command a mise tool puts on `PATH`, the page its tool ships (a `man/man<N>/` tree or loose, like `doc/rg.1`), one another tool supplies ([eza](https://eza.rocks)'s man archive), an alias's, one [help2man](https://www.gnu.org/software/help2man/) writes from `--help`, or its parent command's | [`packages/shell/src/ManPages.ts`](../packages/shell/src/ManPages.ts) links them into `$XDG_CACHE_HOME/man`, first on `MANPATH` (set in the shell package's environment file; its trailing `:` keeps `man`'s own search path after it, and `NO_GLOBAL_RCS` skips the macOS `path_helper` command); it runs from the same `post-tools` hook, and `.zshrc` reruns it in the background when a `mise.lock` or `conf.d` has changed |

The [man-page publisher](../packages/shell/src/ManOutput.ts) accepts
only a local version link or an absent destination. A real directory stops
replacement. Each background generator locks a separate state file and
publishes its input stamp only after success.
The [help2man cache](../packages/shell/src/Help2man.ts) prunes only regular
files named for encoded executable paths. Both generators use the same
[directory checks](../packages/shell/src/CacheOutput.ts) to reject symlinked
cache directories and ancestors.

`~/.zshenv` is the only zsh file in `$HOME`; it sets `ZDOTDIR` and loads the
rest. The same file is linked at `$ZDOTDIR/.zshenv`, because a zsh that
inherits `ZDOTDIR` reads that path and skips `~/.zshenv`.
[`packages/shell/files/path.md`](../packages/shell/files/path.md) diagrams every
way a process can start.

## Build graph

[hk](https://hk.jdx.dev) selects every check ([Quality gates](#quality-gates)),
running fast tools and [owner tests](../packages/repository-policy/src/Tests.ts) directly.
The [development tasks](../mise.toml) provision tools, the Bun workspace and
git hooks, and run hk.
[Effected](https://github.com/spencerbeggs/effected) discovers workspace directories
for [executable links](../apps/cli-universe/src/WorkspaceBins.ts). The
[workspace catalog](../package.json) pins the [fork](https://github.com/gkze/effected)
by commit. Its root manifest leaves runtime dependencies to its workspaces,
so the host declares them directly. Update the pin to a verified commit on
[`gkze/patches`](https://github.com/gkze/effected/tree/gkze/patches),
refresh the [lockfile](../bun.lock) and check a clean frozen install.

On macOS, [mise-apple-sdk](../packages/mise-apple-sdk) can set `SDKROOT`
to a pinned SDK without administrator access. GUI asset compilers such as
`actool` and `ibtool` still require [Xcode](../packages/xcode).

Build [Meerkat](../packages/meerkat) with its native toolchains.
[Cargo](https://doc.rust-lang.org/cargo/) reads the
[Rust workspace](../packages/meerkat/Cargo.toml), and
[Swift Package Manager](https://www.swift.org/documentation/package-manager/)
reads the [Swift manifest](../packages/meerkat/Package.swift). Signing,
notarization and installation run on the host.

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

  projectbun["Bun · locked release"]
  effect["effect 4.2.1"]
  oxc["npm: oxfmt · oxlint · tsrs"]
  tsc["oxfmt · oxlint · tsrs --noEmit · bun test"]
  projectbun --> tsc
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

The [Cargo workspace](../Cargo.toml) owns the [lockfile](../Cargo.lock),
[dependency policy](../.config/deny.toml) and shared compiler cache.
`mise run oxlint-effect:build` builds the Node-API module with napi-rs; hk's
`oxlint-effect-codegen` step runs it and fails when the regenerated loader or
declarations differ from the checkout.

[Isomer](../packages/isomer) builds itself during [setup](../mise.toml).
The order matters on a clean checkout. The
[binding generator](../packages/blood-effect) needs the native lint module
to check generated code, and the integration tests need a working Isomer
library. Other packages still use their own build commands.

```mermaid
flowchart TD
  accTitle: Setup dependencies for the Isomer integration tests
  accDescr: Building the lint addon enables the binding check.
  tools["Tools and workspace dependencies"] --> lint["oxlint-effect build"]
  tools --> native["Isomer native build"]
  native --> check["Check generated bindings"]
  lint --> check
  check --> tests["Isomer integration tests"]
```

For the steps inside the native build, see the
[product graph](../packages/isomer/internals.md#native-build-reuse).
The [app planning example](../packages/isomer/README.md#plan-a-computation)
shows how to inspect dependencies without building an application.

## Quality gates

[hk](https://hk.jdx.dev) runs one shared step list
([`.config/hk.pkl`](../.config/hk.pkl)) for `hk check`, `hk fix`, and
`pre-commit`, plus git hooks:

- **pre-commit:** fast shared steps in `fix` mode on staged changes, with
  [gitleaks](https://gitleaks.io) scanning staged content.
- **commit-msg:** [Conventional Commits](https://www.conventionalcommits.org) (`check-conventional-commit`).
- **pre-push:** [scan outgoing commits](../apps/cli-universe/src/PushScan.ts)
  with `gitleaks`, then run `hk check --all --slow`, as `mise run check`
  does. Each update covers the
  proposed tip back to the previous remote tip, including intermediate commits.
  New branches and tags cover their entire ancestry. Deletions add no commits.
  The scan requires full history and refs that resolve to commits. Fetch missing
  history before retrying. Scanner errors block the push even when the scanner
  exits successfully.

[Hook installation](../mise.toml) uses local Git configuration. After upgrading
an existing checkout, run `mise run --no-deps --skip-tools hooks:install`.
The launchers skip automatic tool installs and dependency preparation. Run
`mise run setup` to provision missing tools. For a separate scan of all local
branches and tags, run `mise run audit:history`. To profile individual steps,
set `HK_TIMING_JSON` to a writable file outside the checkout. Profile the
nested full check separately with `hk check --all --slow` and its own file.

Every tool runs at its strictest setting: every rule category on and warnings
failing. A rule is off or relaxed only where it contradicts another enabled
rule or the platform, with the reason next to the exception in that tool's
config.

The [hook configuration](../.config/hk.pkl) selects files and defines the
checks for each format. The [tool manifest](../mise.toml) pins their versions.
For a new format, follow the [tooling requirements](../AGENTS.md#tooling)
and wire the same diagnostics into both editors.

[Repository policy](../packages/repository-policy) requires a README for each
app and package. [rumdl](https://rumdl.dev/md073/) checks marked contents lists
against headings. [Lychee](https://lychee.cli.rs) checks local links and
fragments offline, including references from unchanged guides. The slow
check also follows external links and requires a successful response.

Generated lock material (`.mise/locks/` and a device's `locks/`) is excluded
from every step: [`mise.lock`](../mise.lock) pins each directory by digest, so no fixer may
rewrite it.

The [repository tasks](../mise.toml) prepare a fresh checkout with
`mise run setup`, run fast checks with `mise run lint`, apply fixes with
`mise run fix` and run the full pre-push checks with `mise run check`.

[EmmyLua settings](../.emmyrc.json) require parameter and return annotations
on public Lua functions. The [check hook](../.config/hk.pkl) rechecks the
workspace when Lua files or those settings change. Host API declarations,
such as the [Rex bindings](../packages/rex/types/rex.lua), describe the
calls the configuration uses. The [Rex generator](../packages/rex/src/Types.ts)
checks the declaration against the [pinned action schema](../packages/rex/types/font.schema.json)
offline. Code that decodes external data must check
its shape at runtime before relying on an annotated type.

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
because Zed installs extensions only from there; [`zed-efm`](../packages/zed-efm)
and [`zed-blood`](../packages/zed-blood), not in Zed's registry, are each
installed once as a dev extension.

Left to hk: checks across the whole project or the network (tsrs's project
check also runs in its server; Knip, Clippy's `-D warnings` build, tests,
cargo-deny, osv-scanner, lychee, `mise dot diff`, Mermaid rendering, the
private-email and secret scans), and v8r for files whose schema is only in
[`.config/v8rrc.yml`](../.config/v8rrc.yml)'s catalog (editors' servers find
schemas through `$schema` and SchemaStore).

### Formal verification

Use the [verification evidence commands](../packages/repository-policy/README.md#verification-evidence)
to check whether selected tests catch deliberate defects and to compare
instrumented files with the source inventory. Coverage describes observed
execution. It cannot establish a proof or authorize skipping a test.
The [slow hooks](../.config/hk.pkl) always run the selected coverage and
mutation requests in full. The [measurement baselines](../packages/repository-policy/src/Measurement.ts)
guard the planner, plugin and selected Blood decisions. Native measurements
run separately on a provisioned Mac. The [Swift controls](../packages/repository-policy/src/SwiftMutations.ts)
exercise failure handling in isolation. The [Rust coverage runner](../packages/repository-policy/src/RustCoverage.ts)
builds each workspace with its own configuration and records branch counts.
The [report schema](../packages/repository-policy/src/Evidence.ts) records
the scope of each measurement.

[Lean 4](https://lean-lang.org/) checks the [Isomer reference](../packages/isomer/src/Reuse.lean)
on fast runs. The [compiler pin](../mise.toml) supplies the standard
library and language server. Compiler warnings fail the check, including
unfinished proofs. Guarded axiom reports detect changes in the seven
theorems' dependencies. The [coordinator test](../packages/isomer/src/Coordinator.integration.ts)
runs the same source to produce differential cases. See the
[proof boundary](../packages/isomer/internals.md#evaluation-contract).

[Quint](https://quint-lang.org) type-checks each model on fast runs.
The slow [hk checks](../.config/hk.pkl) run the seeded tests. The models check
finite cases and reject deliberately unsafe outcomes. Models with a
simulation also check longer histories with reproducible seeds.

- [Isomer evaluation](../packages/isomer/src/evaluation.qnt) compares reuse
  against fresh evaluation across conditional reads, changes of input and
  interruption before publication. It also checks platform compatibility
  and missing [execution evidence](isomer-design.md#qualification-before-accepting-a-worker).
  The [contract](../packages/isomer)
  describes the finite model and its assumptions.
- [Computation](../packages/isomer/src/computation.qnt) compares two
  interpreters and tests when changing request order is observable.
  [Intent](../packages/isomer/src/intent.qnt) distinguishes lost replies,
  duplicate attempts and distinct requests with identical payloads.
- [Blob persistence](../packages/sequoia-secure-enclave/src/save_blob.qnt)
  checks every reachable state and verifies closure under all modeled steps,
  including crashes. It assumes one writer, an existing parent directory and
  successful syncs that persist the corresponding data or directory entries.
- [Key discovery](../packages/sequoia-keystore/secure-enclave/src/backend_state.qnt)
  enumerates file and certificate subsets for three identifiers and checks
  successful scans, interrupted reads and retries under monotonic imports.
- [Installer trust](../packages/mise-sparkle/lib/sparkle_trust.qnt)
  checks a finite matrix of policies, installations, candidate classes,
  archive signatures and placement outcomes. Longer histories use simulation.
- [Bundle publication](../packages/mise-sparkle/lib/publication.qnt) checks
  interruption between moves and receipt publication. The
  [placement tests](../packages/mise-sparkle/tests/sparkle_test.lua) suspend
  the installer at those boundaries. Neither check models power loss.
- [Effect admission](../packages/meerkat/src/invocation.qnt) checks one
  queued request across token changes, dispatcher restarts and timeout.
  The [daemon](../packages/meerkat/Sources/MeerkatDaemon/Rules/EffectAdmission.swift)
  checks ownership before and after asking the host about liveness. This
  assumes retired generations never return. [Replay tests](../packages/meerkat/Tests/MeerkatDaemonTests/EffectAdmissionTests.swift)
  force retirement during that lookup. Already admitted work can finish
  after retirement. Each run closes its own
  [power assertions](../packages/meerkat/Sources/MeerkatDaemon/Effects/PowerAssertions.swift)
  on stop and immediately releases any late acquisitions.

These models describe contracts. Implementation tests remain necessary for
the filesystem, certificate store and installer. On macOS,
[Kani](https://model-checking.github.io/kani/) also checks the
[Rust library](../packages/sequoia-secure-enclave/src/lib.rs) and
[FFI adapter](../packages/sequoia-secure-enclave/src/ffi.rs) directly.
The [Swift bridge](../packages/sequoia-secure-enclave/src/Enclave.swift)
and [CryptoKit](https://developer.apple.com/documentation/cryptokit) lie
outside the proofs. A separate [routing harness](../packages/openpgp-card/src/route.rs)
checks which provider receives a request with symbolic identity labels,
provider availability and all flag values. It assumes the identity comparison
faithfully represents equality of the decoded credentials.

For published conformance tests, prepare the pinned
[validation vectors](../packages/json-schema/README.md#verification) and
[pointer vectors](../packages/json-pointer), export both suite paths and run
`mise run test:conformance`. This lane requires both inputs and disables the
verdict cache. Ordinary unit tests remain offline when paths are absent.
The [verification workflow](../.github/workflows/verification.yml) checks out
both suites at pinned commits. Weekly and on manual dispatch it also runs
10,000 simulations per model with the workflow run number as the seed.
Use the same number with `quint test --backend=typescript --seed=<number>
--max-samples=10000 <model>` to reproduce a run.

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
| Bun                                                                                                               | Project release pinned in [mise.toml](../mise.toml)                                                                                                                                       | Per-platform checksums in [mise.lock](../mise.lock)                                                                                                                             |
| Vendored / HTTP assets (`mise-plugin-types`, LuaUnit, [distilled](https://github.com/dmmulroy/distilled-lua))     | Release/commit URL and SHA-256 in `mise.lock`; `distilled-vendor` hk step enforces byte identity for [`mise-sparkle`](../packages/mise-sparkle)                                           | Checked by mise and hk                                                                                                                                                          |
| [Sparkle](https://sparkle-project.org) apps (`sparkle:` plugin)                                                   | `latest` from each app's Sparkle appcast, version in `mise.lock`; 24-hour release age; app's own updater disabled                                                                         | Sparkle EdDSA signature (OpenSSL 3), code signature, notarized Developer ID + Team ID (or pinned leaf `certificate`), bundle ID                                                 |
| [Homebrew](https://brew.sh) casks (`brew-cask:`)                                                                  | Installed once to `~/Applications`; apps update themselves                                                                                                                                | Team ID and bundle ID recorded beside each entry in `mise.toml`                                                                                                                 |
| Hash-pinned macOS apps (`macos-app:`, e.g., Capy, Omnigent)                                                       | Exact version, release URL, and SHA-256 in package `mise.toml`; apps update themselves (or bumped by hand)                                                                                | SHA-256 checked by mise; notarized Developer ID, Team ID, and bundle ID recorded beside each entry                                                                              |
| User-fork prereleases (`OpenCodex`, `magpie` in [`apps/user-gkze`](../apps/user-gkze))                            | CLI: `latest` fork prerelease in `mise.lock`; app: version, URL, and SHA-256                                                                                                              | Asset digests (`SHA256SUMS`); app is ad-hoc signed (not notarized), documented exception                                                                                        |
| Zed Nightly (`zed:` plugin) and Zoom (`zoom:` plugin)                                                             | Latest from vendor endpoint (no published checksums); apps manage their own updates                                                                                                       | Notarized Developer ID, Team ID, and bundle ID checked before install (Zoom's `.pkg` installer never runs)                                                                      |
| Zeron (`zeron:` plugin)                                                                                           | Latest from the release manifest, which publishes a SHA-256 per asset; the app manages its own updates                                                                                    | Archive SHA-256 checked against the manifest; notarized Developer ID, Team ID, and bundle ID checked before install                                                             |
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
  enclave["Secure Enclave<br/>P-256 signing and SSH<br/>Touch ID"]
  order["card-order preference<br/>(~/.config/openpgp-card/card-order)"]
  agent["openpgp-card-ssh-agent<br/>(fork, LaunchAgent)"]
  octgit["oct-git<br/>(fork, gpg.program)"]
  gh["GitHub: SSH auth +<br/>Verified commits"]
  kos["keys.openpgp.org<br/>verified emails"]

  primary --> yubikeys
  primary --> enclave
  primary -.->|kept on| backup
  order -.-> agent & octgit
  yubikeys --> agent --> front["enclave-ssh-agent"] -->|ssh| gh
  enclave -->|pinned authentication subkey| front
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
  entries), GitHub keys pinned in a read-only file, the
  [combined agent](../packages/openpgp-card) for
  client keys, and the weakest algorithms subtracted from OpenSSH's defaults.
