# Agent instructions

Standing rules for anyone (human or agent) changing this repository. They are
enforced by review and, where possible, by [hk](https://hk.jdx.dev) hooks.

## Layout

- `apps/` holds executable entrypoints, `packages/` holds reusable building
  blocks. Both are flat: one level of directories ([`apps/device-zeus`](apps/device-zeus),
  [`packages/starship`](packages/starship)), never nested categories. Apps are named
  `<kind>-<name>`. A package that extends another tool rather than serving a
  feature of the machine is named after that tool ([`mise-sparkle`](packages/mise-sparkle),
  [`oxlint-plugin-universe`](packages/oxlint-plugin-universe)). Every app and package has a `README.md`
  saying what it is, what it provides and how it fits in.
- Keep file selection in [hk](.config/hk.pkl). Build products with their
  native toolchains and run owner tests directly.
- **Packages are features (the Common Closure Principle).** What changes
  together lives together: one package holds everything a feature needs,
  whatever kind of thing it is (tools, dotfiles, apps, macOS defaults,
  LaunchAgents, hooks, scripts and their tests, libraries, zsh completions).
  Don't split a feature by platform or file type. A feature that exists only
  on one platform is its own package, which other devices leave out
  ([`packages/rex`](packages/rex), [`packages/macos-desktop`](packages/macos-desktop)). A GUI app goes in the package
  of the feature it serves; [`macos-desktop`](packages/macos-desktop) takes the rest.
- **Colocate by module, not by language.**
  - Inside a package, code serving one module sits together whatever its
    language (a Swift
    [`src/Enclave.swift`](packages/sequoia-secure-enclave/src/Enclave.swift)
    beside the [`src/ffi.rs`](packages/sequoia-secure-enclave/src/ffi.rs) that
    calls it, a Rust [`src/native.rs`](packages/oxlint-effect/src/native.rs)
    beside the [`src/native.js`](packages/oxlint-effect/src/native.js)
    generated from it).
  - Split directories by feature or purpose, never by language or toolchain
    (`swift/`, `rust/`, `ts/`, `native/`, `bindings/`); point each toolchain at
    the shared tree (`[lib] path` in Cargo, `path` in SwiftPM).
  - Keep each toolchain's manifest at the package root (`Cargo.toml`,
    `Package.swift`, `package.json`).
  - Only deviate when a tool requires a fixed path and can't be configured
    otherwise (Neovim's `lua/` on its runtimepath), with the reason beside it.
- A device is `apps/device-<name>`. Its `mise-config/` directory becomes
  `~/.config/mise`, and `mise-config/conf.d/` holds relative symlinks to the
  packages it composes. Global-only mise settings live only in the device's
  `config.toml`, with any tools only that device needs.
- A user is `apps/user-<name>`, holding everything specific to one person:
  identity and keys, accounts and forge paths, licensed assets, and personal
  tuning (Dock, fonts, editor settings). A device names its user by linking it
  as `mise-config/conf.d/user`.
- **Packages are person-neutral.** No names, keys, emails, org paths or
  personal preferences in `packages/`. Where a package's file needs a
  person's settings, it includes a file the user app links (as
  `~/.config/git/user` and `~/.ssh/config.d/user` do).
- **Preserve acronyms and initialisms.** Treat each as one word in prose,
  filenames and identifiers. Use `API`, `APIClient`, `parseURL` and
  `invalidUTF8`. Lowercase the whole initial word in lower camel case
  (`apiClient`, `httpServer`). Keep lowercase path and naming conventions
  (`api-client`, `api_client`), established spellings (`macOS`, `Wasm`),
  and exact names required by external interfaces or repository tooling.
  For example, the [test selector](packages/repository-policy/src/Tests.ts)
  looks for `src/Cli.ts`.
  For generated names, change the source or generator and regenerate.

Until another user joins, migrate callers and configuration together
and remove obsolete interfaces. Keep deployment choices in apps and preserve
existing user data.

## Tooling

- **mise first.** Prefer native [mise](https://mise.jdx.dev) features (tools, `[dotfiles]`,
  `mise bootstrap` sections, plugins) over custom scripts. Install every tool
  through mise.
- **Self-contained.** Prefer mise-installed tools (such as
  [OpenSSH](https://www.openssh.com) and [OpenSSL](https://www.openssl.org)
  from [conda-forge](https://conda-forge.org)) over the copies the OS ships.
- **Bleeding edge, guarded.** Track the latest versions, behind the 24-hour
  minimum release age, exact pins and lockfiles.
- **Reproducible, not manual.** Anything vendored or pinned is fetched by
  tooling (a mise tool with a checksum, a lockfile), never copied by hand.
- **Every language, toolchain and file format gets a best-in-class formatter,
  and a best-in-class linter wherever one exists.**
  - Where applicable, also add a type checker, a test runner (with tests for
    its logic), and a project-local language server.
  - Introducing a new format means adding its tools to [`mise.toml`](mise.toml),
    its steps to [`.config/hk.pkl`](.config/hk.pkl), and its editor wiring to
    both [`.zed/settings.json`](.zed/settings.json) and
    [`.nvim.lua`](.nvim.lua) in the same change, so editors format on save and
    report what hk reports (a linter with no language server goes in
    [`.config/efm-langserver.yaml`](.config/efm-langserver.yaml) for
    [Zed](https://zed.dev) and in [`.nvim.lua`](.nvim.lua)'s
    [nvim-lint](https://github.com/mfussenegger/nvim-lint) table).
  - Where a tool doesn't exist, use the closest check (evaluator, syntax check
    or parse check) and say so.
- **Maximum strictness.** Every tool runs at its strictest: every rule
  category on and warnings failing. A rule is off or relaxed only where it
  contradicts another enabled rule or the platform, and the reason sits next to
  the exception. Every JSON, YAML and TOML file is checked against a schema; a
  file with no schema anywhere is excluded in
  [`.config/hk.pkl`](.config/hk.pkl) with the reason.
- **Reuse, don't reinvent.** Generic functionality comes from the platform's
  built-ins or best-in-class existing packages (vendored if the runtime can't
  install them). Only domain-specific logic is written here.
- **No shell scripts unless absolutely necessary.** Automation, tasks and
  scripts are written in **[Bun](https://bun.sh) TypeScript**. Shell is
  acceptable only where the platform requires it (shell startup files) or for a
  one-line invocation inside a tool's config; anything with logic belongs in
  TypeScript. Existing multi-line steps in [`.config/hk.pkl`](.config/hk.pkl)
  are legacy migration items ([roadmap.md](docs/roadmap.md)), not precedent for
  new shell scripts.
- **TypeScript is [Effect](https://effect.website).**
  - Programs are Effect values: typed failures (tagged errors), boundary data
    decoded with `Schema`, I/O through Effect's services (`FileSystem`, `Path`,
    `ChildProcess`, `Config`, `Console`), and dependencies provided as layers.
  - **Library-first, composable CLIs (no `scripts/`).** TypeScript
    packages expose their library API via subpath exports (`"./*": "./src/*.ts"`),
    export a composable `effect/cli` command at `./Cli`, expose a standalone
    `bin` entrypoint (`src/Bin.ts` using `Script.main`), and mount into
    [`apps/cli-universe`](apps/cli-universe) (`universe <pkg> ...`). Every
    `effect/cli` flag must declare both a short and a long option (enforced by
    `universe/cli-flag-short-and-long` in
    [`packages/oxlint-plugin-universe`](packages/oxlint-plugin-universe)).
    There are no `scripts/`, `tools/` or similar directories beside `src/`:
    what a hook, task or launchd agent runs is the package's `Bin.ts`
    (enforced by hk's [repository-policy](packages/repository-policy) step).
  - No `async`/`await`, `try`/`catch`, `throw`, `process.argv` or `console` in
    a package's own logic.
  - Synchronous host callbacks (an Oxlint rule's visitor) use Effect's data
    modules (`Option`, `pipe`, `Schema`) without running an Effect per call.
  - Exception: independently deployable skill scripts in
    [`packages/skills`](packages/skills) depend only on the
    [Node.js](https://nodejs.org) standard library and TypeScript (zero npm
    dependencies) so skills require only a JavaScript runtime, while keeping the
    same declarative, data-oriented, typed-result style.
- **[Blood](https://blood-lang.org) is available across the repository.** Apps
  and packages may use Blood on its own or alongside other languages. Register
  Blood packages in [`workspace.blood`](workspace.blood) and keep each module's
  sources together ([decision](docs/decisions.md#blood-across-the-repository-2026-12-23)).
- **Declarative, data-oriented, factored once.** Describe what varies as data
  (a table of records) and write one function over it; prefer pure functions
  and Effect's combinators to loops and mutation. Nothing is written twice:
  reuse Effect and [Effected](https://github.com/spencerbeggs/effected)
  for shared runtime, command, filesystem and testing support.
- **No relative imports in TypeScript.** A package imports its own modules
  through its `package.json` `"imports"` map (`#…`, such as
  `"#*": "./src/*.ts"`, imported as `#Protocol` with no extension) and other
  packages by name. [Oxlint](https://oxc.rs/docs/guide/usage/linter) enforces both.
- All hk hooks must pass. Commit messages follow [Conventional Commits](https://www.conventionalcommits.org).

## Machine conventions

- **Strict [XDG](https://specifications.freedesktop.org/basedir-spec/latest/).** Nothing writes dotfiles into `$HOME` beyond what a
  package declares in its `home_allow_<name>` var, and nothing lands in
  `~/.local/bin` beyond `[dotfiles]` entries and `bin_allow_<name>` vars
  ([`packages/xdg`](packages/xdg) checks both); redirect tools with env vars or settings. Go
  only as far as a tool natively supports: no wrappers, symlink tricks or
  patches to move files it can't be configured to move. Allow those entries
  instead, with the reason beside them.
- **Git identity by forge path.** `~/Development/github.com/<org>/` selects the
  profile through `includeIf`; there is no fallback identity.
- **User-level apps.** GUI apps install to `~/Applications` with `appdir` set
  on every cask. System-level only when the app requires it, with the reason
  next to the entry.
- **Never declare MDM-owned apps.** The list is in
  [`apps/device-zeus/mise-config/config.toml`](apps/device-zeus/mise-config/config.toml).
- **Linux is a future target.** A cross-platform feature package keeps its
  macOS-only parts in sections only macOS applies (`bootstrap.macos`,
  `bootstrap.settings.macos`) or behind `os` keys (tools, packages); dotfiles
  and hooks take no `os` key, so a platform-only one belongs in a
  platform-only feature package.

## Verification and operational invariants

- Prepare a fresh checkout or worktree with `mise run setup` (installs the repo
  toolchain, runs `mise deps`, builds [`oxlint-effect`](packages/oxlint-effect), and installs `hk` git
  hooks).
- Run `mise run lint` (fast checks), `mise run fix` (autofix/format), and
  `mise run check` (full `hk check --all --slow`, matching `pre-push`). Preview
  dotfile link changes with `mise dot diff`.
- **Never edit or format lock directories** (`.mise/locks/`,
  `apps/*/mise-config/locks/`): `mise.lock` pins them by digest.
- **Lock new global tools selectively:** `mise install <tool>` re-locks all
  entries; run `mise lock --global <tool>` and check `git diff` on `mise.lock`.
- **Moving a `[dotfiles]` source breaks live symlinks immediately** (including
  git signing and SSH) until `mise dot apply` runs.

## Privacy and security

- Never commit private email addresses, secrets or credentials. Emails live
  only in uncommitted `~/.config/git/profiles/*.local` files.
- Secrets live in [Infisical](https://infisical.com) and reach a command only through
  `infisical run`; never export them from shell startup or write them to
  files (documented exception: per-user Keychain reads in `apps/user-<name>`
  such as `BASETEN_API_KEY` and `RCLONE_PASSWORD_COMMAND`). Recovery roots stay
  offline, on paper. See [decisions.md](docs/decisions.md#secrets-paper-roots-infisical-for-operational-secrets-2026-11).
- Verify downloaded apps: signature, notarization and Team ID (documented
  exceptions: un-notarized [Sparkle](https://sparkle-project.org) apps pinned by leaf `certificate`, and
  ad-hoc signed personal forks, with the reason beside each entry).
- Agents never handle secret key material, passphrases or PINs; a human
  enters them.

## Documentation

[`docs/`](docs) explains the repository; update it in the same change as what it
describes. Keep **mechanisms, categories and exceptions** in prose and link to
canonical config files ([`mise.toml`](mise.toml), [`Cargo.toml`](Cargo.toml), [`conf.d/`](apps/device-zeus/mise-config/conf.d)) rather than
duplicating exhaustive app/tool inventories that drift.

- **Write for the next reader.** Start with the task or decision. Use active
  verbs, sentence case for headings and each project's own capitalization.
  Put exceptions beside the step they affect. Lead troubleshooting entries
  with a symptom, then give the cause and a remedy or verification step.
  Group decisions by subject. Mark a replaced decision **Superseded** or
  **Partly superseded** and link to the replacement. Preserve linked headings.
- **Keep navigation current.** Wrap contents lists in `<!-- TOC -->` and
  `<!-- /TOC -->` so [rumdl](https://rumdl.dev/md073/) can check and refresh
  them. Run `rumdl check --fix <file>` after changing headings.
- **Link named references to their sources.** In repository prose
  ([README.md](README.md), [AGENTS.md](AGENTS.md), [`docs/`](docs), app and
  package `README.md`s, and runbooks — excluding independently deployable units
  such as [`packages/skills/files/skills/`](packages/skills/files/skills)),
  link every named internal reference (other docs, apps, packages, config
  files, scripts, skills) to its relative path (and `#section` anchor when a
  specific section is meant), and link named external projects, tools,
  standards, and upstream repositories to their canonical HTTPS URLs on first
  mention in each document. Keep internal linkage consistent: link packages and
  apps to their directory rather than `README.md` (unless targeting a specific
  `#section` anchor or the `README.md` file itself). [lychee](https://lychee.cli.rs)
  checks local links and fragments offline in the fast checks. The full
  `mise run check` also checks external links.
- [philosophy.md](docs/philosophy.md): the reasoning behind these rules
- [decisions.md](docs/decisions.md): design choices and roads not taken; add
  an entry when a choice is made or reversed
- [architecture.md](docs/architecture.md): layout, composition, bootstrap
  order, build graph, quality gates, supply chain
- [gotchas.md](docs/gotchas.md): non-obvious behavior; add an entry when
  something surprising costs time
- [roadmap.md](docs/roadmap.md): planned work and open decisions
- [research.md](docs/research.md): research directions kept ready to explore
