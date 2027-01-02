# Decisions

Look up a choice by subject. Dates record when we made it. For current
procedures, use the [architecture guide](architecture.md) and package READMEs.
When a decision changes, link the old entry to its replacement and keep its
heading so existing links still work.

<!-- TOC -->

- [Repository structure](#repository-structure)
  - [One repository for everything, open to everyone (2026-11)](#one-repository-for-everything-open-to-everyone-2026-11)
  - [Packages by feature, not by platform (2026-11-22)](#packages-by-feature-not-by-platform-2026-11-22)
  - [TypeScript: Effect first, Bun as the toolchain (2026-11)](#typescript-effect-first-bun-as-the-toolchain-2026-11)
  - [Blood across the repository (2026-12-23)](#blood-across-the-repository-2026-12-23)
  - [No scripts directories (2026-12-17)](#no-scripts-directories-2026-12-17)
- [Builds and verification](#builds-and-verification)
  - [Choose ownership per operation (2026-12-29)](#choose-ownership-per-operation-2026-12-29)
  - [Rotate pending tickets after restoring a build journal (2026-12-29)](#rotate-pending-tickets-after-restoring-a-build-journal-2026-12-29)
  - [Keep build recipes with their projects (2026-12-29)](#keep-build-recipes-with-their-projects-2026-12-29)
  - [Validate project reads before admission (2026-12-29)](#validate-project-reads-before-admission-2026-12-29)
  - [Prove the reference and test the implementation separately (2026-12-29)](#prove-the-reference-and-test-the-implementation-separately-2026-12-29)
  - [Specify evaluation before storage (2026-12-28)](#specify-evaluation-before-storage-2026-12-28)
  - [Separate declaration, scheduling and reuse (2026-12-28)](#separate-declaration-scheduling-and-reuse-2026-12-28)
  - [Keep sandbox selection inside the worker (2026-12-28)](#keep-sandbox-selection-inside-the-worker-2026-12-28)
  - [Per-platform native sandbox backends behind one honest policy (2026-12-30)](#per-platform-native-sandbox-backends-behind-one-honest-policy-2026-12-30)
  - [Store artifact bytes separately from execution state (2026-12-28)](#store-artifact-bytes-separately-from-execution-state-2026-12-28)
  - [Separate artifact identity from filesystem projection (2026-12-29)](#separate-artifact-identity-from-filesystem-projection-2026-12-29)
  - [Give each store root one database owner (2026-12-29)](#give-each-store-root-one-database-owner-2026-12-29)
  - [Make the owner the sole MVCC checkpoint trigger on Turso 0.9.0-pre.10 (2026-12-30)](#make-the-owner-the-sole-mvcc-checkpoint-trigger-on-turso-090-pre10-2026-12-30)
  - [Declare repository consumers, checks, transfer fencing and disposable device composition in Isomer (2026-12-30)](#declare-repository-consumers-checks-transfer-fencing-and-disposable-device-composition-in-isomer-2026-12-30)
  - [Close Isomer M5–M10 locally inside Universe with a Mise provisioning seam (2026-12-31)](#close-isomer-m5m10-locally-inside-universe-with-a-mise-provisioning-seam-2026-12-31)
  - [Cargo decides native package freshness (2026-12-29)](#cargo-decides-native-package-freshness-2026-12-29)
  - [Ship one executable per host (2026-12-28)](#ship-one-executable-per-host-2026-12-28)
  - [Bootstrap from an empty seed (2026-12-28)](#bootstrap-from-an-empty-seed-2026-12-28)
  - [Verify native reuse before omitting compiler calls (2026-12-28)](#verify-native-reuse-before-omitting-compiler-calls-2026-12-28)
  - [Choose the smallest supported build operation (2026-12-29)](#choose-the-smallest-supported-build-operation-2026-12-29)
  - [Run owner tests directly (2026-12-22)](#run-owner-tests-directly-2026-12-22)
  - [Share the Blood grammar (2026-12-24)](#share-the-blood-grammar-2026-12-24)
  - [Generate Effect services from Blood (2026-12-23)](#generate-effect-services-from-blood-2026-12-23)
  - [Git hook scope (2026-12-14)](#git-hook-scope-2026-12-14)
  - [Formal verification coverage (2026-12-12)](#formal-verification-coverage-2026-12-12)
- [Machine configuration and distribution](#machine-configuration-and-distribution)
  - [Mac fleet deployment on demand (2026-12-30)](#mac-fleet-deployment-on-demand-2026-12-30)
  - [Machine configuration: mise, not Nix (2026-11)](#machine-configuration-mise-not-nix-2026-11)
  - [Sparkle apps: a mise backend plugin, mise as the updater (2026-11-24)](#sparkle-apps-a-mise-backend-plugin-mise-as-the-updater-2026-11-24)
  - [Un-notarized sparkle apps: pinned by certificate (2026-12-02)](#un-notarized-sparkle-apps-pinned-by-certificate-2026-12-02)
  - [macOS SDKs: a mise backend plugin from Apple's Software Update catalog (2026-12-06)](#macos-sdks-a-mise-backend-plugin-from-apples-software-update-catalog-2026-12-06)
  - [Monocode from a personal fork (2026-12-18)](#monocode-from-a-personal-fork-2026-12-18)
  - [Fork desktop app, upstream CLI for OpenCode (2026-12-18)](#fork-desktop-app-upstream-cli-for-opencode-2026-12-18)
  - [Meerkat surface coverage (2026-12-16)](#meerkat-surface-coverage-2026-12-16)
  - [Meerkat releases from the monorepo (2026-12-12)](#meerkat-releases-from-the-monorepo-2026-12-12)
- [Identity and credentials](#identity-and-credentials)
  - [Identity: an OpenPGP tree on a YubiKey (2026-11)](#identity-an-openpgp-tree-on-a-yubikey-2026-11)
  - [Secure Enclave signing: a sequoia key store backend (2026-11-24)](#secure-enclave-signing-a-sequoia-key-store-backend-2026-11-24)
  - [Sq's OpenSSL pin: one value, a launch check (2026-11-28)](#sqs-openssl-pin-one-value-a-launch-check-2026-11-28)
  - [Secrets: paper roots, Infisical for operational secrets (2026-11)](#secrets-paper-roots-infisical-for-operational-secrets-2026-11)
  - [Baseten's key: keychain and mise env (2026-11-28)](#basetens-key-keychain-and-mise-env-2026-11-28)
  - [Shared keychain agent (2026-12-14)](#shared-keychain-agent-2026-12-14)
  - [Cloud drive tokens: rclone's config encrypted, keychain password (2026-11-28)](#cloud-drive-tokens-rclones-config-encrypted-keychain-password-2026-11-28)
- [Search and storage](#search-and-storage)
  - [Session search: Antfly and a Blood program (2026-12-22)](#session-search-antfly-and-a-blood-program-2026-12-22)
  - [Autobrain: one model for every source (2026-12-22)](#autobrain-one-model-for-every-source-2026-12-22)
  - [Autobrain: an archive, and parts that can be replaced (2026-12-23)](#autobrain-an-archive-and-parts-that-can-be-replaced-2026-12-23)
  - [Blood libraries as packages of their own (2026-12-23)](#blood-libraries-as-packages-of-their-own-2026-12-23)
- [Superseded decisions](#superseded-decisions)
  - [OpenCode from upstream (2026-12-17)](#opencode-from-upstream-2026-12-17)
  - [OpenCode from a personal fork, in the user app (2026-11-26)](#opencode-from-a-personal-fork-in-the-user-app-2026-11-26)
  - [OpenCode (Rune): hash-pinned, no appcast feed (2026-11-28)](#opencode-rune-hash-pinned-no-appcast-feed-2026-11-28)
- [Smaller choices](#smaller-choices)
  - [Shell, prompt and themes](#shell-prompt-and-themes)
  - [Editors and language servers](#editors-and-language-servers)
  - [Apps and packaging](#apps-and-packaging)
  - [Tooling, testing and lockfiles](#tooling-testing-and-lockfiles)
  - [XDG and system](#xdg-and-system)

<!-- /TOC -->

## Repository structure

Start here for where code lives and how packages fit together.

### One repository for everything, open to everyone (2026-11)

- **Scope:** universe holds device configuration and all personal software
  (libraries, CLIs, desktop apps, services, web apps, research). Existing
  repositories are ported in as it matures.
- **Open source:** the repository is public, built so others can consume,
  fork, recombine or join it.
- **Users as apps:** each person's specifics live in `apps/user-<name>`, beside
  the devices that name them. Not taken: a `packages/user-<name>` package
  (a person isn't a reusable building block), keeping specifics outside the
  repository in overlays (in-tree users are a goal), and deferring the layout
  until a second user appears.
- **Where the line falls:** identity, accounts, forge paths, licensed assets
  and personal tuning (Dock, fonts, trackpad speed, editor settings) belong to
  the user. Tool and app selections, and opinionated defaults such as Caps
  Lock as Escape, stay in packages, where a user takes them by composing the
  package or not.
- **Composition:** the user app is one more `conf.d` link (`conf.d/user`); mise
  merges its tables into the packages'. Single-file configs that need
  personal values include a file the user app links: git includes
  `~/.config/git/user` last (signing, profiles), and SSH includes
  `~/.ssh/config.d/user` first (the client key). Commit signing moved to the
  user too, since a card-free user can't sign with `oct-git`.
- **[`packages/openpgp-card`](../packages/openpgp-card)** was split out of `base` and `macos` ([Sequoia](https://sequoia-pgp.org),
  card tools, [`oct-git`](https://codeberg.org/openpgp-card/oct-git), the card-backed SSH agent), so a user without a card
  leaves it out.
- **The inverted design** is one research direction among several, kept in
  [research.md](research.md), not the planned end state.

### Packages by feature, not by platform (2026-11-22)

- **The principle:** the Common Closure Principle (Robert C. Martin's package
  principles; cohesion in Constantine and Yourdon's _Structured Design_):
  what changes together lives together. Informally, locality of behavior, or
  packaging by feature. Ousterhout's "deep modules" is related but different:
  it measures how much an interface hides, not where code lives. The scattered
  case is what he calls information leakage.
- **Before:** `packages/base` (everything OS-neutral) and `packages/macos`
  (everything macOS) split most features in two or more. Starship was spread
  across both packages' configs, `base`'s templates and `macos`'s script and
  LaunchAgent. Rex was spread across `base` (config, reload hook, palettes),
  `macos` (app, CLI link, Remote Control default, theme script) and
  `packages/rex-client`.
- **After:** `base` and `macos` became `shell`, `cli-tools`, `gnu-userland`,
  `runtimes`, `git`, `ssh`, `secrets`, `starship`, `coding-agents`, `rex`,
  `zed` and `macos-desktop`. `rex-client` merged into `rex`, and the Zed
  package-manager plugin (`mise-plugin-zed`) into `zed` (split out again as
  `mise-zed`, 2026-11-26). Each package also
  declares its own environment file and zsh completions.
- **Kept:** the person-neutral boundary between packages and user apps. It
  protects privacy and makes forking possible; it isn't a choice of layout.
- **Constraint:** mise's `[dotfiles]` and hooks take no `os` key, so a
  cross-platform package can't hold macOS-only dotfiles or hooks. Features
  that exist only on macOS (`rex`, `zed`, `macos-desktop`) are their own
  packages instead; cross-platform ones keep only LaunchAgents,
  `bootstrap.settings.macos` entries and `os`-keyed casks.
- **Not taken:** keeping `base`/`macos` and recording the trade (cheap, but
  every feature change kept touching two or more packages); a per-feature
  `macos/` sub-fragment linked separately (two links per feature, with the
  device having to know which features have one); a catch-all `apps` package
  (grouping by kind, the thing being removed).
- **Cost:** at the time of the split, the device linked 16 packages instead of
  6 (now grown further in [`apps/device-zeus/mise-config/conf.d`](../apps/device-zeus/mise-config/conf.d)), and hooks
  for one phase come from several packages, in `conf.d` name order.
- **Inside a package (2026-11-24):** the same principle applies to source
  trees. Modules group by feature or purpose, never by language or toolchain,
  under any name: `oxlint-effect`'s Rust moved from `native/lib.rs` to
  `src/native.rs`, beside the `native.js` and `native.d.ts` napi-rs generates
  from it. Nothing required `native/`. Cargo, SwiftPM and napi-rs all take an
  explicit source path, so the toolchains we use handle a shared tree. The
  exception is a path a tool requires and can't be told otherwise, such as
  Neovim's `lua/` on its runtimepath.

### TypeScript: Effect first, Bun as the toolchain (2026-11)

**Project runtime (2026-12-28).** Pin a versioned [Bun](https://bun.sh)
release in [mise.toml](../mise.toml). The rolling canary archive changed
under the locked URL and the original asset disappeared. A fresh worker
must be able to verify the same archive as a warm one. Device runtime
choices remain independent.

- Effect is installed before any TypeScript exists, so packages and apps are
  designed around it rather than retrofitted.
- Bun workspaces, declared only in the root [`package.json`](../package.json) (workspace list,
  dependencies on workspace packages, one [`bun.lock`](../bun.lock)). Each workspace package
  lists its own dependencies, as the isolated linker requires. Code outside a
  workspace package, such as a mise package's hook script, imports workspace
  packages through the root's dependencies.
- No relative imports: each package maps `#*` to `./src/*.ts` in its
  `package.json` `"imports"`, a Node.js standard that Bun and TypeScript
  resolve natively. The map supplies the extension, so imports omit it
  (`#Protocol`) and still resolve under plain Node, which doesn't guess
  extensions; a non-TypeScript module gets an exact entry (`"#native":
  "./src/native.js"`). `universe/no-import-extension` enforces this and
  autofixes. Imports name what they mean rather than where the file
  sits, and moving a file doesn't break its importers' paths. Oxlint enforces
  it repo-wide with `eslint-plugin-no-relative-import-paths` (loaded through
  `jsPlugins`; `allowSameFolder: false`, and its autofix writes `#…`). Not
  taken: a regex in `no-restricted-imports`, and Oxlint's built-in
  `import/no-relative-parent-imports`, which misses `./`.
- [Oxc](https://oxc.rs) formats and lints (reversed 2026-11-22; Bun canary had been the whole
  toolchain, with `bun fmt` and `bun lint`). [Oxfmt](https://oxc.rs/docs/guide/usage/formatter) runs with its defaults;
  [Oxlint](https://oxc.rs/docs/guide/usage/linter) runs every stable rule category, type-aware rules through `tsrs-lint`
  ([tsrs](https://github.com/oxc-project/tsrs), Oxc's Rust port of TypeScript 7), and ESLint plugins.
  [mise](../mise.toml) sets Oxlint's backend path explicitly so an unrelated
  executable on the host cannot take precedence. tsrs also type-checks whole projects
  (`tsrs --noEmit --fast`, replacing `bun check`) and serves the editor, so
  one TypeScript implementation does all three. Bun installs packages, runs
  code and tests. Reasons: Oxlint (1.x, mise-installed
  and locked) rivals Bun's speed, and it loads the relative-import plugin.
  Oxlint's JS plugins are alpha, and Oxfmt is pre-1.0. The npm builds are
  used, since JS plugins need Oxlint's JavaScript runtime.
- Oxfmt formats JSON and JSONC too, replacing [Biome](https://biomejs.dev) (2026-11-22), so one
  toolchain covers both. Oxlint has no JSON rules, so JSON gets no linter:
  Oxfmt's parse is the closest check, and Biome's duplicate-key rule is the
  one thing given up.
- [`packages/oxlint-effect`](../packages/oxlint-effect) (prototype, 2026-11-22) runs Oxlint's native rules
  in-process through a [napi-rs](https://github.com/napi-rs/napi-rs) Node-API module over Oxc's own crates, rather
  than wrapping the CLI. Hand-written code is kept to the Rust glue (Oxlint's
  language server's in-memory path: `LintService::run_source` over a one-file
  file system) and one `Effect.try`; napi-rs generates the loader and the
  TypeScript declarations, diagnostics reuse `oxc_napi`'s `ErrorLabel` and
  `Severity`, and the config type is the `oxlint` package's own
  `OxlintConfig`. Trade-offs: `oxc_linter` has no stability promise and isn't
  published, so it comes from the Oxc repository at a release tag's commit
  and the glue may break on upgrades; JS plugins and type-aware rules live in
  the Oxlint app, so they don't run. Not taken: wrapping
  `oxlint --format json` (full behavior, no Rust, one process per call).
- [`packages/oxlint-plugin-universe`](../packages/oxlint-plugin-universe) (2026-11-22) holds the repository's own
  Oxlint rules as one JS plugin (`universe/…`), built on Oxlint's API:
  `@oxlint/plugins`' `definePlugin` and `defineRule`, the `createOnce` rule
  form, ESLint selectors, its fixer and its `RuleTester`. A rule's logic is
  written with Effect's data modules (`Option`, `pipe`; `Schema` once a rule
  takes options), reversing "Effect isn't used yet" the same day: a pure
  function finds the violation and the visitor only reports it. Visitors run
  synchronously per AST node, so no Effect is run there (`Effect.runSync`
  would cost and buy nothing). Loading Effect adds about 40 ms to a lint run
  (0.28 s to 0.32 s over the repo). Not taken: `no-restricted-imports` (has
  no autofix) and `import/extensions` (no "leave the rest alone" mode, and it
  didn't report `#` imports).
- [Module headers](../packages/oxlint-plugin-universe/README.md#module-documentation)
  (2026-12-28) are optional. The
  [`universe/module-comment-style` rule](../packages/oxlint-plugin-universe/src/rules/module-comment-style.ts)
  formats them as multiline [JSDoc](https://jsdoc.app/) while preserving
  short declaration comments. Oxfmt's
  [multiline setting](https://oxc.rs/docs/guide/usage/formatter/config-file-reference#jsdoc-commentlinestrategy)
  would expand both. A blank line or file tag distinguishes a module header
  from documentation on the first declaration in a file without imports.
- All TypeScript is Effect (2026-11-22). The first mise scripts (hostname,
  starship-flavor, zsh-completions) were plain Bun: `async` functions,
  hand-rolled argv checks and type guards, thrown errors. They are now
  `effect/cli` commands over Effect's `FileSystem`, `Path`, `ChildProcess`,
  `Config` and `Schema` (completions.toml is decoded by a schema, parsed by
  Effect's own TOML module), and what varies is data: hostname's table of name
  stores, starship-flavor's appearance-to-file record (now
  catppuccin-flavor's). Tests swap a service
  for a layer (the completions tests provide a fake `Mise`) instead of
  passing callbacks. Cost: a script loads Effect before it starts (about 80 ms
  for starship-flavor), and needs the Bun workspace installed, as rex-themes
  already did.
- **Superseded (2026-12-23).** The shared Bun helpers introduced on 2026-11-22
  moved to the [Effected fork](https://github.com/gkze/effected). See the
  [dependency setup](architecture.md) for updates.
- **Consume [Effected](https://github.com/spencerbeggs/effected) from Git (2026-12-23).**
  The [catalog](../package.json) selects one revision for the command, testing,
  filesystem, schema and workspace APIs. This lets projects use the fork
  before a registry release. The fork maintains its source exports and
  [TypeScript](../tsconfig.json) compatibility in its
  [Carry stack](https://github.com/gkze/effected/blob/carry/control/.carry/config.json)
  so each consumer can use the same Git revision directly. The workspace
  override keeps the SDK and the host on the same Effect runtime.
- Installs use Bun's isolated linker, exact versions and a 24-hour minimum
  release age.
- `node_modules` comes from mise's built-in `bun` deps provider (`[deps.bun]`
  in the root [`mise.toml`](../mise.toml), `bun install`), not a hand-written
  task: it reinstalls whenever `package.json`, `bun.lock` or a workspace
  member's `package.json` changes or `node_modules` is missing, and with
  `auto = true` it runs before `mise run` and `mise exec`. Bootstrap runs it
  once, after tools ([`packages/runtimes`](../packages/runtimes) `post-tools`).
- [`packages/skills`](../packages/skills) scripts use only the
  [Node.js](https://nodejs.org) standard library and TypeScript (2026-12-05).
  Agent Skills are independently deployable units, so requiring Effect or a Bun
  workspace alongside a skill is an unfair runtime assumption. Skill scripts
  keep the same declarative, data-oriented, typed-result style (`Result` unions,
  tagged errors, injected ports for testability) with zero npm dependencies, run
  directly under `#!/usr/bin/env node`, and run their test suites under
  `node --test`.
  `mise deps` is experimental;
  only the repo's `mise.toml` enables `experimental`. It isn't
  `--frozen-lockfile` (2026-11-23): frozen, it rejected every dependency
  change before the command that made it could run. A matching `bun.lock` is
  left as it is, and [hk](https://hk.jdx.dev)'s `bun-lockfile` step (`--frozen-lockfile --dry-run`)
  fails a commit or push whose lockfile doesn't match. Not taken: git hooks
  (post-checkout, post-merge) as the trigger, which miss hand edits and CI,
  and run on a fresh clone before bootstrap has installed Bun.

### Blood across the repository (2026-12-23)

Any app or package may use [Blood](https://blood-lang.org). The
[Autobrain trial](#session-search-antfly-and-a-blood-program-2026-12-22)
showed that its typed failures and services fit our programming model.
The shared [workspace](../workspace.blood) and [checks](../.config/hk.pkl)
already support multiple packages. Keep each feature's code together,
including any bindings. The [TypeScript rules](../AGENTS.md#tooling)
still apply to the TypeScript in a mixed-language package.

### No scripts directories (2026-12-17)

Every package's TypeScript lives in its `src/` as a library, with a `Cli.ts`
command mounted in [`apps/cli-universe`](../apps/cli-universe)
(`universe <pkg> …`) and a `Bin.ts` that hooks, tasks and launchd agents run.
The [packaging check](../packages/repository-policy) flags files in new
`scripts/` and `tools/` directories. [`packages/skills`](../packages/skills) is exempt: its scripts
deploy with the skills and depend only on the Node.js standard library.

Not taken: one shared "dev workflows" package. The scripts share nothing but
[Effected](https://github.com/spencerbeggs/effected) helpers, so a single package would have grouped unrelated features by
language, against the Common Closure rule in [AGENTS.md](../AGENTS.md#layout).
Also not taken: renaming the folder (`tools/`, `dev/`). The code is each
feature's logic, not a second-class add-on to `src/`, and `Cli.ts` already
marks the executable part.

## Builds and verification

Package manifests define build inputs. The [hooks](../.config/hk.pkl)
select checks for changed files and run the full suites before a push.

### Choose ownership per operation (2026-12-29)

Require a [domain recipe](isomer-domains.md) to compose existing operations
unless it demonstrates a new, general obligation. Dedicated product and
bundle instructions hid the tool, workspace and bundler. Express those
dependencies in the [plan](../packages/isomer/src/plan.blood) and keep
[execution authority](../packages/isomer/src/snapshot.blood) separate.
The [candidate algebra](isomer-algebra.md) gives tests for this decision.

Keep [Isomer](../packages/isomer) declarations meaningful as responsibility
moves from a native provider to a library or deeper construction. A single
project-wide switch would force a caller to replace its resolver just to
build a generator. Instead [qualify each substitution](isomer-design.md#choose-ownership-independently)
against the same consumer and version changes in meaning. Keep native
locks with their resolvers. Reserve [portable pins](isomer-design.md#portable-resolution)
for external inputs Isomer resolves. Operational history cannot replace them.

For a named goal, accept a trusted [project tree](../packages/isomer/internals.md#load-a-declaration)
as authority before initial selection. A checkout can change and revert
during observation. A verified directory supplies one coherent input
without trusting checkout timestamps. Keep installed tools and execution
grants separate from this choice.

### Rotate pending tickets after restoring a build journal (2026-12-29)

Bind each [admission and retry](../packages/isomer/src/work.blood) to a
fresh nonce as well as its generation and attempt. Numeric counters can
repeat after local storage loss. Keep tickets valid over an intact restart
so clients can still cancel pending work. An exact rollback restores every
local witness, including the nonce. Require [offline rotation](../packages/isomer/internals.md#evaluation-boundary)
of all pending tickets together before accepting clients after a restore.
This keeps ordinary execution local without requiring a separate service
to track the latest database generation.

**Partly superseded for the [MVCC owner](isomer-store.md).**
Keep snapshot IDs stable for inspection. Require a fresh ticket after every
owner restart, including an apparently intact restart. A client can reconnect
automatically and resubmit its current inputs. It must check that the new
ticket names the intended snapshot before cancelling or finishing work.
Never renew authority from an old ticket or a queued row alone. The
[restore experiment](isomer.md#storage-and-worker-experiments) explains
why a local generation counter cannot guarantee detection.

Keep a committed value separate from permission to deliver it. Resume can
verify a receipt and the complete destination. If either is missing, leave
the effect indeterminate. Only a fresh request for materialization can
create missing output. An explicit build asking for that destination can
supply the request. Refuse to replace conflicting contents. This preserves
intentional deletions across background recovery.

### Keep build recipes with their projects (2026-12-29)

Put named artifact declarations in a project-root `Isomer.ts`.
[Meerkat](../packages/meerkat/Isomer.ts) selects its own executable
product and app target. [Isomer](../packages/isomer) supplies the
[constructors](../packages/isomer/src/Goals.ts) and
[native discovery](../packages/isomer/src/SwiftDiscovery.ts). Generating handles
from the native manifest preserves both namespaces without maintaining a
parallel dependency graph. Keep discovery explicit because evaluating a
[SwiftPM](https://www.swift.org/documentation/package-manager/) manifest
runs code. [Planning and execution](isomer-design.md#project-manifests)
have separate authority.

Select exports through [`eval`](../packages/isomer/src/Cli.ts). Importing
an unrestricted project module would let inspection run arbitrary code.
The [interpreter](../packages/isomer/src/Interpret.ts) accepts only pure
declarations and records the [observed modules](../packages/isomer/src/Manifest.ts).
This limits library composition. The [self-build](../packages/isomer/Isomer.ts)
uses the same selection path but retains a trusted native bootstrap so
generation works before the generated modules exist. Keep that authority
at the [CLI boundary](../packages/isomer/src/Cli.ts) so a caller of the
[generic client](../packages/isomer/src/Client.ts) cannot request an
implicit build. The [migration criteria](isomer-domains.md#bootstrap-adapters-and-projects)
also apply to discovery.

### Validate project reads before admission (2026-12-29)

An [inspected declaration](../packages/isomer/src/Manifest.ts) can
select a source that the [worker](../packages/isomer/src/work.blood)
opens later. Passing only the plan allowed the previous selector to
produce a receipt after its helper changed. Carry the observed paths,
digests and missing configuration through the [generated protocol](../packages/isomer/src/protocol.blood).
[Check them](../packages/isomer/src/snapshot.blood) before copying sources
and again before admission. Recheck the captured bytes separately.
A matching receipt cannot discharge these checks.

Keep the precondition separate from durable execution identity. Once
admitted, the plan and its input objects suffice for replay without
granting access to the original directory. The [model](../packages/isomer/src/evaluation.qnt)
shows how alternating changes can fool rereads. Require stable inputs
until a provider supplies an immutable revision or equivalent evidence.
See the [qualification questions](isomer-design.md#questions-before-widening-reuse).

### Prove the reference and test the implementation separately (2026-12-29)

Use [Lean 4](https://lean-lang.org/) to prove general properties of a
small [executable reference](../packages/isomer/src/Reuse.lean). Generate
examples from that same definition for the [coordinator test](../packages/isomer/src/Coordinator.integration.ts).
A finite sample cannot establish the theorem. A theorem about the model
cannot certify the native evaluator, recovery protocol or performance.
Keep [operational models](architecture.md#formal-verification) and
[independent comparisons](isomer.md#acceptance-gates-across-steps) alongside it.

### Specify evaluation before storage (2026-12-28)

[Isomer](../packages/isomer) uses fresh evaluation as the reference for
reuse. A branch change can preserve the answer while replacing a dependency.
The [executable contract](../packages/isomer/src/evaluation.qnt) therefore
checks both the result and the observations retained for the next demand.
Keeping storage out of the model lets different implementations share
the same correctness test.

For example, a check reads whichever file a setting selects. Both files
exist. After switching the setting, a test that checks only the Boolean
answer would miss a stale dependency. The next edit exposes the bug.

```mermaid
flowchart TD
  accTitle: Two identical answers can predict different outcomes
  accDescr: After switching from A to B, deleting B exposes a stale read of A.
  start["Select A · both files exist"] --> switch["Select B"]
  switch --> good["Yes · record B"]
  switch --> stale["Yes · incorrectly keep A"]
  good -->|Delete B| right["No · agrees with fresh evaluation"]
  stale -->|Delete B| wrong["Yes · stale result"]
```

Run the [file selection example](../packages/isomer/README.md#how-reuse-works)
to check both the answer and the dependency.

The [Effect client](../packages/isomer/src/Client.ts) calls the
[generated native service](../packages/isomer/src/Native.ts) in a
[Bun worker](../packages/isomer/src/Evaluate.ts). A worker keeps synchronous
foreign calls off the caller's event loop. The pinned Blood compiler rejects
vectors in exported records. The [entry point](../packages/isomer/src/entry.blood)
therefore borrows bounded byte slices carrying the same JSON representation
as the [coordinator](../packages/isomer/src/coordinator.blood). The coordinator
owns shared work independently of any one caller. Only Blood starts it.
The [integration tests](../packages/isomer/src/Native.integration.ts) isolate
fresh evaluation from the compiler and coordinator executable.

[Binding generation](../packages/isomer/src/Bindings.ts) uses the direct
[generator](../packages/blood-effect) as its bootstrap and independent
cache control. An unchecked generated signature could call a changed
ABI before detecting drift. Only load the generated service after a
validated generation has witnessed the same library, header and module bytes. The
[projection evaluator](../packages/isomer/src/projection.blood) reuses
deterministic emissions within a trusted build. It keeps execution of the
packaged emitter outside the shared socket protocol. The two projections
share a private store lock. This bounds concurrency to one emission at
a time and lets another process reuse committed work after a restart.
[Measure actual cost](../packages/isomer/README.md#measure-binding-reuse)
before extending this policy to other workloads.

### Separate declaration, scheduling and reuse (2026-12-28)

Keep one evaluation interface. [Typed declarations](../packages/isomer/src/Goals.ts)
describe values. The [native planner](../packages/isomer/src/plan.blood)
checks the graph. Scheduling may follow newly discovered dependencies,
while reuse independently requires validated evidence. A fixed graph
would force generated imports into an overly broad input set. Arbitrary
callbacks would let unobserved reads determine cacheable results.

Treat worker and target compatibility separately. An isolation request
confers no execution or publication rights. Keep the existing local
bootstrap authority while qualifying each platform. The [design study](isomer-design.md)
records the prior art, alternatives and counterexamples for each decision.

### Keep sandbox selection inside the worker (2026-12-28)

Use a [Blood service](../packages/isomer/src/sandbox.blood) for probing,
running and cancelling an isolated attempt. Putting backend flags in
[goals](../packages/isomer/src/Goals.ts) would couple every caller to the
worker implementation. Bind the chosen profile to the attempt and check
its controls against independent qualification. The evaluator retains
publication authority. The [draft contract](isomer-design.md#replacing-a-sandbox-backend)
requires [worker qualification](isomer.md#storage-and-worker-experiments)
before enabling any backend.

### Per-platform native sandbox backends behind one honest policy (2026-12-30)

Compile one typed, platform-neutral `SandboxPolicy` in
[sandbox.blood](../packages/isomer/src/sandbox.blood) and
[sandbox.rs](../packages/isomer/src/sandbox.rs) to the strongest native
primitive on each host operating system rather than chasing a
lowest-common-denominator wrapper:

- **macOS (`macos-seatbelt`, plus opt-in `macos-host`):** Bind directly to
  `libSystem`'s `sandbox_init` C ABI inside a single-threaded re-exec
  entrypoint (`isomer seatbelt-exec`), generating deny-by-default SBPL from
  canonicalized paths with closed extra descriptors, scrubbed environment,
  minimal deterministic `PATH`, APFS `clonefile` copy-on-write staging for
  Blood/SwiftPM caches, and wall-clock timeout teardown. Reserve `macos-host`
  (distinct profile fingerprint) for host-entitled steps such as `codesign`.
- **Linux (`linux-namespaces`, with `linux-landlock` planned):** Rootless
  user, mount, PID, UTS, network and IPC namespaces are implemented in
  [sandbox.rs](../packages/isomer/src/sandbox.rs) (`isomer_linux_ns_exec` /
  `isomer linux-ns-exec`) with `pivot_root`, recursive `MS_RDONLY` bind
  mounts, `PR_SET_NO_NEW_PRIVS` + capability drop, and `close_range`. The
  sandbox layer is qualified on Linux 7.2.12 aarch64 for 7 controls
  (`NoNetwork`, `ImmutableInputs`, `PrivateWrites`, `ClosedDescriptors`,
  `CleanEnvironment`, `NoAmbientIPC`, `Descendants`); Blood-owned `Sealed`
  execution (`sealed.blood`) currently runs only through macOS Seatbelt
  until Linux Blood binaries and end-to-end `Sealed` wiring land.
  `linux-landlock` offers no controls so `probe` fails closed.
- **Windows (`windows-staged`, `windows-appcontainer` planned):** Offer no
  controls until implemented so `probe` fails closed.
- **Portable (`wasm-pure`):** Retain [worker.rs](../packages/isomer/src/worker.rs)
  for zero-authority pure transforms.

Every policy field maps 1-to-1 to a verifiable kernel control and fails
closed at `probe` when unsupported on the host: `virtual_work_root`
requires `PathVirtualization`, `IsolatedLoopback` is distinct from
`HostLoopback`, `ipc: Deny` is distinct from macOS `OsMinimum`, and
`memory_bytes` / `max_procs` require `MemoryLimit` / `ProcessLimit` rather
than pretending macOS `setrlimit` enforces per-sandbox caps.

### Store artifact bytes separately from execution state (2026-12-28)

Use [content-addressed files and a local Turso journal](isomer-design.md#durable-artifacts-and-execution).
The [relational MVCC owner](../packages/isomer/src/owner.blood) stores
typed metadata rows rather than large binary objects. Keep large binary
objects outside it and commit their references, evidence and attempt state
together. A filesystem-only catalog would also have to implement that
transaction. Keep existing caches intact during [qualification](../packages/isomer/src/artifact_tests.blood).
Recovery must distinguish replayable work from effects that need live
reconciliation.

### Separate artifact identity from filesystem projection (2026-12-29)

Every property a consumer can observe must follow from the artifact and
a declared policy, or the operation must account for it separately before
reuse. Include the policy in the key of the operation that applies it.
Store a property per entry only when it can vary independently of all
other recorded data and policy.

- A file identifies its bytes by digest and length and carries one
  executable flag. Files with different flags share the same byte object.
  Their identities differ, including in receipts for standalone files.
- A directory names a versioned canonical manifest of sorted names,
  kinds and child identities. [TreeV1](../packages/isomer/src/tree.blood)
  already records the flag. Changing it changes every ancestor manifest.
  Preserve the encoding and digests of unchanged trees.
- A symbolic link records the exact target bytes. Preserve the link
  without following it. A read through it must also account for intermediate
  links, the resolved target and the projection in force.

An executable is a file whose format and platform a consumer can check.
A tool describes invocation with a file, runner, execution platform and
dependency closure. A [WebAssembly](https://webassembly.org/) runner can
consume a file without execute permission. A receipt records evidence
about an operation. Separate these roles from stored kinds when replacing
the [current result type](../packages/isomer/src/plan.blood).

Map relative path, kind and executable flag to filesystem metadata under
a versioned projection. Set it explicitly and verify the complete result.
For example, the [SDK writer](../packages/antfly/src/SdkModes.ts) derives
permissions from layout and mount policy. A private delivery can require
`0600` without changing artifact identity. Keep ownership, timestamps and
other permission bits out of portable file identity. Revisit per-entry
modes only if an actual input needs independent variation that policy,
archive bytes and delivery cannot express.

The [qualification plan](isomer-design.md#qualifying-filesystem-projections)
keeps the defaults open. Until the relevant checks pass, keep refusing
executable tree members and links.

### Give each store root one database owner (2026-12-29)

**Partly superseded** by the
[checkpoint trigger decision][owner-checkpoint-trigger].

Use [one owner process](isomer-store.md) per private root in the next
store revision. The [pinned Turso core](https://docs.rs/crate/turso_core/0.8.4/source/database.rs#2063)
rejects the multiprocess WAL option with MVCC. Independent opens still
require coordination to avoid data loss. Route all clients through the
owner and give concurrent writers independent connections. Use
`BEGIN CONCURRENT` and make operations that protect the same invariant
write a common row. Snapshot isolation alone permits write skew. All
persistent metadata now lives in [owner.blood](../packages/isomer/src/owner.blood)
(`store/owner.db`, `OWNER_FORMAT = 1`); the legacy `turso_sdk_kit` KV
adapter (`store.blood` / `isomer.db`) has been retired.

[owner-checkpoint-trigger]: #make-the-owner-the-sole-mvcc-checkpoint-trigger-on-turso-090-pre10-2026-12-30

<!-- rumdl-disable-next-line MD063 -->
### Make the owner the sole MVCC checkpoint trigger on Turso 0.9.0-pre.10 (2026-12-30)

The 0.8.4 core failed to reopen an acknowledged store whose owner crashed
between logical log truncation and sync.
[Turso PR #9770](https://github.com/tursodatabase/turso/pull/9770) fixes that
checkpoint path in 0.9.0-pre.10, now the [pinned core](../Cargo.lock).
Keep automatic checkpoints disabled
(`PRAGMA mvcc_checkpoint_threshold = -1`) because core swallows checkpoint
errors: the owner is the sole trigger with an Isomer-owned limit of
4,120,000 bytes and a latched gate. Never infer completion from a zero
logical offset; require `PRAGMA wal_checkpoint(TRUNCATE)` to report non-busy
with equal, nonnegative frame counts and verify that `.db-log` and `.db-wal`
both remain single-link, zero-length regular files. Reject `PRAGMA`,
`ATTACH`, `DETACH` and `VACUUM` at parse time before `prepare()`, and poison
the database handle on any fatal I/O error so calls fail closed until close
and reopen. On Apple platforms, wrap platform I/O in `FullFsyncIO` so
open-time recovery promotes `Fsync` to `FullFsync`. Use `store/owner.db`
in fresh roots (no backward-compat `-v2` suffix while unreleased). The
single staticlib links `turso_core` 0.9.0-pre.10 directly through
[mvcc.rs](../packages/isomer/src/mvcc.rs), and
[owner.blood](../packages/isomer/src/owner.blood) owns all persistent
tables (`format`, `request`, `build`, `destination`, `evaluation`,
`evaluation_manifest_entry`, `evaluation_trace`, `rule_snapshot`,
`rule_definition`, `rule_record`, `projection_cache`, `artifact_slot`,
`work_journal`), retiring the legacy `turso_sdk_kit` KV store (`store.blood` /
`isomer.db`). Also adds [value.blood](../packages/isomer/src/value.blood) and
[Platform.ts](../packages/isomer/src/Platform.ts). The full contract is in
the [store contract](isomer-store.md).

<!-- The decision heading names all four components; keep the full title. -->
<!-- rumdl-disable-next-line MD063 MD013 -->
### Declare repository consumers, checks, transfer fencing and disposable device composition in Isomer (2026-12-30)

Keep progressive ownership: Isomer declares repository consumers across all
27 `packages/*/Isomer.ts` manifests (including
[isomer](../packages/isomer/Isomer.ts),
[oxlint-effect](../packages/oxlint-effect/Isomer.ts),
[meerkat](../packages/meerkat/Isomer.ts),
[macos-tcc](../packages/macos-tcc/Isomer.ts),
[openapi-blood](../packages/openapi-blood/Isomer.ts) and
[antfly](../packages/antfly/Isomer.ts)) plus
[apps/cli-universe/Isomer.ts](../apps/cli-universe/Isomer.ts). Native
`Invoke` declarations currently fail closed with `Unavailable` in Blood
until Blood-owned `Sealed` execution lands.
[UniverseManifests.integration.ts](../packages/isomer/src/UniverseManifests.integration.ts)
(covering all 27 `packages/*/Isomer.ts` manifests) and
[meerkat/Isomer.integration.ts](../packages/meerkat/src/Isomer.integration.ts)
verify deterministic loading, evidence and planning; compilation and
membership stay with
[SwiftPM](https://www.swift.org/documentation/package-manager/),
[Cargo](https://doc.rust-lang.org/cargo/), `napi`,
[Blood](https://blood-lang.org), [Bun](https://bun.sh) and Meerkat's bundler.
Step 2 also persists the canonical `SharedCache` (`evaluation`,
`evaluation_manifest_entry`, `evaluation_trace` — used by
[sealed.blood](../packages/isomer/src/sealed.blood) and tested across
restart in [owner_tests.blood](../packages/isomer/src/owner_tests.blood))
and rule snapshots (`rule_snapshot`, `rule_definition`, `rule_record` —
used by `owner_evaluate_rules`) in `store/owner.db`'s normalized BCNF
tables (`OWNER_FORMAT = 1`, alongside `request`);
production store cutover (`coordinator.blood` -> `owner.blood`) and
delegated native execution are approved and active, while live `$HOME`
switchover and live `hk` replacement remain held for approval.

[Checks.ts](../packages/isomer/src/Checks.ts) declares the repository
check catalog and maps changed files to gates, omitting a check only with
complete passing evidence matching content-derived input, tool and config
digests (never path-only hashes). Unknown files and global configuration
widen to every check, and missing, stale or malformed evidence forces the
affected checks to run. The catalog is conformance-checked against
[`.config/hk.pkl`](../.config/hk.pkl) step names, and reconciliation with the
independent full gate fails closed on a missed check or wrong skip.
Replacing live [hk](../.config/hk.pkl) checks waits for approval.

[Remote.ts](../packages/isomer/src/Remote.ts) selects compatible workers,
fences stale owner epochs, verifies transfer keys, lengths and SHA-256
digests, deduplicates cohorts only when epochs and requirements match, and
scores shared execution including transport against local execution. Live
cross-host scheduling remains open.

[Activation.ts](../packages/isomer/src/Activation.ts) and
[Composition.ts](../packages/isomer/src/Composition.ts) verify
transactional generation install, rollback, recovery, collection, drift
refusal and order-independent device composition only in disposable
destinations, through 5 person-neutral fixture tests in
[Composition.integration.ts](../packages/isomer/src/Composition.integration.ts)
and 3 real-device tests in
[IsomerComposition.integration.ts](../apps/cli-universe/src/IsomerComposition.integration.ts).
`materializeDevicePlan` propagates executable bits, confines
package-relative sources, and fails closed by default on unsupported mise
dotfile modes (external `~/` sources, `mode = "template"`, `merge = true`) —
or reports them explicitly under `skipUnsupported` — rather than fabricating
placeholder content. Unmanaged user data is preserved; live mise parity for
templates and merge, and live `$HOME` switchover, wait for approval.
The temporary TypeScript `NativeExec` stopgap has been removed; native
`Invoke` declarations fail closed with `Unavailable` until the Blood engine
owns `Sealed` staging, sandboxing, and publication.

<!-- rumdl-disable-next-line MD063 -->
### Close Isomer M5–M10 locally inside Universe with a Mise provisioning seam (2026-12-31)

After M1–M4 established the unified MVCC store, `tree.blood` projections,
Blood-owned `Sealed` execution ([sealed.blood](../packages/isomer/src/sealed.blood)),
initial `Sealed` Bun/config targets, and `LinuxNamespaces` qualification on
Linux ARM64, scope local v1 completion inside Universe to **M5–M10** in the
sequence M6a → M6b → **M6c-1** (`bun`) → **M5b** (`/opt/isomer`) → **M6c-2**
(`cargo`, `swift`, `napi`) → M7a/M7b → M8 → M9 → M10, with **M5a's native
Linux x86-64/ARM64 hardware qualification running as a parallel track**.
Every milestone carries the existing
[comparison targets](isomer.md#comparison-targets): warm unchanged or
unrelated requests at `≤0.80×` direct wall and CPU, required edit or revert
at `≤1.10×` direct wall and CPU, with correctness gates first. Milestone
owners below are named explicitly for the prerequisites that previously had
no owner:

- **Three-layer storage and GC (owners assigned to
  [owner.blood](../packages/isomer/src/owner.blood) and
  [ActivationStore.ts](../packages/isomer/src/ActivationStore.ts)):** Keep
  user-owned writable state (`store/owner.db` in
  [owner.blood](../packages/isomer/src/owner.blood), local CAS objects and
  ephemeral scratch) separate from a narrow, stateless, root-owned immutable
  prefix/toolchain store at `/opt/isomer` on **both** macOS (same Data APFS
  volume with Spotlight/Time Machine exclusions and `uchg`/root ownership,
  preserving `clonefile(2)` COW and avoiding Apple's restricted
  `fs_snapshot_create` entitlement and `/Volumes` spoofing) and Linux
  (`fs-verity` + `composefs`/EROFS where supported, falling back to
  `FS_IMMUTABLE_FL` + `MS_RDONLY` bind mount). State the threat model
  explicitly: same-UID forgery of `owner.db` is out of scope for local v1
  (keeping a dedicated owner UID open later), and attestation
  (`.isomer-seal` recording `TreeV1` digest) lives inside `/opt/isomer`
  itself, verified via an open `O_NOFOLLOW` directory FD held across
  execution. Apply the two-tier fail-closed rule: fail closed
  (`Unavailable`) for `PrefixBound` tools and Q2 validation-skip when
  unprovisioned; verify relocatable CAS inputs directly via SHA-256 on
  unprovisioned hosts. Enforce bottom-up publish / top-down delete, add
  runtime `prefix_id` reference edges and lease-pinned GC roots to
  [owner.blood](../packages/isomer/src/owner.blood), and unify
  [ActivationStore.ts](../packages/isomer/src/ActivationStore.ts) under
  `$XDG_STATE_HOME/isomer/` + the single user CAS before adding the prefix
  store. **Unowned prerequisite assigned:** GC physical sweep and eviction
  policy are owned by [owner.blood](../packages/isomer/src/owner.blood)
  (`gc_root`, `gc_lease`, `artifact_ref`, `owner_gc_plan` reachability and
  crash-safe sweep) with device-generation collection owned by
  [ActivationStore.ts](../packages/isomer/src/ActivationStore.ts): M6a
  defines the policy and bounded sweep, M5b adds prefix-eviction boundaries,
  and M10 validates the unified registry before live `$HOME` cutover. No
  live cutover until physical sweep is crash-safe and eviction is explicit.
- **M5a · Full 3-platform parity (parallel hardware qualification track):**
  Build [Blood](https://blood-lang.org) 0.0.20 reproducibly from source for
  `linux-arm64`, fix
  [sandbox.rs](../packages/isomer/src/sandbox.rs) Linux `LinuxNamespaces`
  (`/proc` mount inside the `CLONE_NEWPID` child and moving
  `.isomer-newroot` out of `out_dir`), add the Linux `Sealed` bridge in
  [sealed.blood](../packages/isomer/src/sealed.blood), lift macOS-only gates
  in [snapshot.blood](../packages/isomer/src/snapshot.blood), and qualify
  `flock(2)` FFI and Bun/Effect E2E across `MacOSARM64`, `LinuxX86_64` and
  `LinuxARM64`. Native Linux x86-64 and ARM64 hardware qualification is a
  **parallel track** with a per-host evidence table (recorded in
  [isomer.md](isomer.md#per-host-qualification-evidence) and mirrored in
  [roadmap.md](roadmap.md#in-progress)); missing native Linux hardware
  evidence never blocks macOS milestones. Budget: `0.80×` warm / `1.10×`
  edit wall and CPU, qualified independently per host. Owner: platform
  descriptors in [Platform.ts](../packages/isomer/src/Platform.ts) and the
  Linux qualification suite, with evidence rows per host.
- **M6a · Streaming `TreeV1` widening, `Sealed` key completeness and GC
  policy:** Widen `TreeV1` and
  [artifact.blood](../packages/isomer/src/artifact.blood) limits with
  streaming chunked I/O (replacing whole-file `Vec<u8>` reads), $O(N \log N)$
  indexed checks (replacing $O(N^2)$ scans and fixing symlink case
  handling), defined Unicode/case-folding rules, and versioned symlink
  normalization; add `TreeV1` directory-manifest inputs and FD-attested
  `/opt/isomer` grants to
  [sealed.blood](../packages/isomer/src/sealed.blood). Close `Sealed` key
  completeness: key the host OS build on macOS (drop the `/usr`/`/bin`
  exemption on Linux), enforce canonical work roots / compiler prefix
  remapping (`--remap-path-prefix`, `-ffile-prefix-map`, `-debug-prefix-map`)
  plus nonce-leak output scanning, replace the global `execution.lock` with
  per-key locks + concurrency limit, allow hard-linked outputs on capture,
  and avoid full-output re-hashing on warm hits. Internalize verified offline
  dependency mirrors as immutable CAS trees with `NoNetwork`. Use clean
  private scratch by default; permit opt-in COW scratch seeds
  (`clonefile`/overlayfs) for heavy Cargo/Swift targets only where proven
  byte-identical to a clean scratch build (keeping Blood clean-scratch until
  Q3 is resolved upstream). **Unowned prerequisites assigned:** `FRAME_LIMIT`
  bypass is owned by [protocol.blood](../packages/isomer/src/protocol.blood)
  with [entry.blood](../packages/isomer/src/entry.blood),
  [coordinator.blood](../packages/isomer/src/coordinator.blood),
  [projection.blood](../packages/isomer/src/projection.blood) and
  [Frame.ts](../packages/isomer/src/Frame.ts), designed in M6a and consumed
  by M6b lock and check graphs; GC physical sweep and eviction policy are
  owned by [owner.blood](../packages/isomer/src/owner.blood) with device
  collection in [ActivationStore.ts](../packages/isomer/src/ActivationStore.ts),
  defined in M6a and validated before M10 cutover. Budget: `0.80×` warm /
  `1.10×` edit wall and CPU.
- **Shared Blood graph algorithms (`graph.blood`), keeping dynamic evaluation
  separate:** Implement `packages/isomer/src/graph.blood` as a pure indexed
  directed-graph algorithm library (topological sort, strongly connected
  components, reachability, `rdeps`, closure slicing) with an explicit
  `StaticDAG` view backing [plan.blood](../packages/isomer/src/plan.blood),
  `Isomer.lock` checking, M8 check ordering, GC reachability and M10
  activation ordering. Keep
  [evaluate.blood](../packages/isomer/src/evaluate.blood) and
  [reuse.blood](../packages/isomer/src/reuse.blood) on their dynamic
  ordered `DemandTrace` + active-stack cycle detection so unselected
  `Rule.Select` branches may legally contain dormant cycles. Extend
  [Reuse.lean](../packages/isomer/src/Reuse.lean) from inductive trees to
  indexed DAGs and bypass the 64 KiB `FRAME_LIMIT` in
  [protocol.blood](../packages/isomer/src/protocol.blood) for large lock and
  check graphs.
- **Canonical pretty-JSON `Isomer.lock` v1, workspace scopes, minimal
  provisioning seam and CLI addressing (M6b, M9):** Do not link
  [mise](https://mise.jdx.dev)'s unstable internal Rust crates. Ship
  `Isomer.lock` v1 in **M6b** with **both** multi-workspace offline `mirrors`
  keyed by `(ecosystem, manifest_rel_path)` and initial toolchain/linter
  `pins` via a minimal pinned `mise` CLI seam (`MiseImporter`, consuming
  `mise.lock` as an upstream resolution hint). Declare lock scopes
  explicitly at workspace/device roots (`/Isomer.lock` for `packages/*` +
  `apps/cli-universe`, `apps/device-<name>/Isomer.lock` for devices), fail
  closed on undeclared nested locks, and enforce cross-lock slot agreement
  unless a device declares an explicit override. Use one `$schema`-validated
  canonical 2-space pretty JSON representation checked by strict decode →
  re-encode → byte-compare in Blood plus Effect
  `onExcessProperty: "error"`, with flat sorted `(slot, platform)` entries,
  `requires` edges, `schema_version` and `ingest_semantics_version`
  (dropping speculative `Range`/`Shared`/`solves` solver hooks from v1),
  explicit portable target states (`Unsupported`, `Resolved`, `Realized` —
  never encoding local host mount state), both upstream fetch digests and
  normalized `TreeV1` digests, and
  `ResolutionTarget = MacOSARM64 | LinuxARM64 | LinuxX86_64 | Portable`
  (keeping `Portable` and `ProviderProvenance` out of `NodeKey`). Never run
  `mise`, `conda` or `uv` as `root`: for prefix-bound tools (`conda:`,
  `pypi:`), compute `prefix_id` from resolved inputs up front, stage
  unprivileged (via `LinuxNamespaces` `virtual_work_root` at
  `/opt/isomer/p/<prefix_id>` on Linux; via deterministic user-space prefix
  relocation + ad-hoc arm64 `codesign` on macOS), hash `TreeV1`, then seal
  into `/opt/isomer/p/<prefix_id>` via the root helper with fresh `nlink == 1`
  inodes. Enforce explicit signature, notarization and Team ID (or pinned
  certificate + Sparkle EdDSA) verification for macOS applications. Keep a
  deterministic Blood lock checker now and defer a general solver. Keep the
  single implied evaluation CLI (`isomer <target>` with `-p <dir>`) and
  reserve shell-safe `<path>:<export>` (`packages/meerkat:app`, `:check`)
  for future multi-target CLI sugar. **Unowned prerequisite assigned:**
  `Isomer.lock` editor and `hk` wiring is owned by
  [Lock.ts](../packages/isomer/src/Lock.ts),
  [lock.blood](../packages/isomer/src/lock.blood) and
  [LockScope.ts](../packages/isomer/src/LockScope.ts) for schema, canonical
  encode/decode, scope resolution and checking in M6b, with the editor and
  hook wiring owned by [`.config/hk.pkl`](../.config/hk.pkl),
  [`.zed/settings.json`](../.zed/settings.json) and [`.nvim.lua`](../.nvim.lua)
  delivered in M8. Budget: `0.80×` warm / `1.10×` edit wall and CPU.
- **M6c-1 · First authoritative relocatable native driver (`bun`) and invoke
  wiring:** Promote **one** explicitly named small relocatable driver,
  `bun`, to authoritative `Sealed` execution using `TreeV1` CAS inputs,
  proving byte-identical clean output and `NoNetwork` reuse over verified CAS
  inputs across the Bun-package and config targets. This milestone explicitly
  owns wiring `Goals.invoke` declarations from
  [Goals.ts](../packages/isomer/src/Goals.ts) through
  [sealed.blood](../packages/isomer/src/sealed.blood) (closing the fail-closed
  `Unavailable` gap for the covered driver) and moving internal worker verbs
  behind `--internal <op>` in [Cli.ts](../packages/isomer/src/Cli.ts) and
  [main.blood](../packages/isomer/src/main.blood), while keeping the single
  implied evaluation CLI. Do **not** start M5b until M6c-1 has landed.
  Budget: `0.80×` warm / `1.10×` edit wall and CPU.
- **M5b · Hardened host-attested `/opt/isomer` prefix and toolchain store
  (Q2):** Implement the stateless root-owned immutable store on macOS (same
  Data volume preserving `clonefile(2)` COW, with Spotlight/Time Machine
  exclusions and `uchg`) and Linux (`fs-verity` + `composefs`/EROFS where
  supported, falling back to `FS_IMMUTABLE_FL` + `MS_RDONLY` bind mount).
  **Root helper contract:** copy each staged prefix into a root-owned `0700`
  staging directory; strip setuid/setgid bits and file capability xattrs;
  apply immutability (`uchg` / `FS_IMMUTABLE_FL` / EROFS); **re-hash
  `TreeV1` from the immutable copy** rather than trusting any unprivileged
  pre-seal digest; write per-prefix `/opt/isomer/p/<prefix_id>/.isomer-seal`;
  publish atomically bottom-up only after every check passes. **Attestation
  binding:** verify `.isomer-seal` through the held `O_NOFOLLOW` directory FD
  and bind `(dev, ino)` or `/proc/self/fd/<fd>` between the held `DirFd` and
  the sandbox path; bind the Linux attestation mode into the
  [sealed.blood](../packages/isomer/src/sealed.blood) policy digest so a
  weaker mode cannot silently hit a stronger-mode cache key. Installing or
  upgrading the root helper requires an explicit user approval gate.
  **Precondition:** before starting M5b, require a causal component latency
  breakdown of [Bindings.ts](../packages/isomer/src/Bindings.ts) (startup,
  engine/worker requests, toolchain discovery, certificate and hashing,
  projection lookup, filesystem I/O, and wait times) so Q2's
  `bindings ≤0.80×` warm target addresses the measured bottleneck. Budget:
  `0.80×` warm / `1.10×` edit wall and CPU, with standalone
  `bindings ≤0.80×` qualified independently.
- **M6c-2 · Remaining `Sealed` native drivers (`cargo`, `swift`, `napi`):**
  After M5b, promote the prefix-bound drivers `cargo`, `swift` and `napi`
  individually across [oxlint-effect](../packages/oxlint-effect),
  [meerkat](../packages/meerkat) filter, [macos-tcc](../packages/macos-tcc),
  [openapi-blood](../packages/openapi-blood) and
  [antfly](../packages/antfly), proving byte-identical clean output and
  `NoNetwork` reuse over verified CAS inputs and `/opt/isomer` prefix grants.
  Budget: `0.80×` warm / `1.10×` edit wall and CPU.
- **2-stage self-hosting and split Meerkat signing (M7a/M7b):** Run self-hosting
  (`M7a`) and Meerkat reproducibility (`M7b`) as independent workstreams.
  **M7a** retires [bootstrap.blood](../packages/isomer/src/bootstrap.blood)'s
  host-execution exception via a pinned seed fixed point
  (`seed → engine₁ → engine₂`, byte-identical, stripping checkout/nonce
  archive paths per Q5). It explicitly includes the bundled [QuickJS](../packages/isomer/src/host.rs)
  declaration host and the complete pinned seed closure (compiler, standard
  library store, Cargo/Blood inputs and embedded Effect bundle), requires
  canonical work roots (fixing nonce-bearing paths before hashing), and
  names target platforms: `MacOSARM64` first, with `LinuxARM64` and
  `LinuxX86_64` qualified once M5a's Blood builds land. Budget: `0.80×`
  warm / `1.10×` edit wall and CPU. **M7b** passes explicit
  `--build-version` into
  [Bundler.swift](../packages/meerkat/Tools/Bundler/Bundler.swift) (removing
  ambient `git rev-list`), qualifies the Deno V8 snapshot and `actool`
  determinism, keeps [Meerkat](../packages/meerkat)'s unsigned `.app`
  bundle `Sealed`, and isolates `codesign` and notarization in `macos-host`.
  **M7b exit condition:** if Apple's `actool` cannot run deterministically
  and hermetically under Seatbelt after qualification, stop and take the
  explicit documented fallback — either pin precompiled `Assets.car` and
  `AppIcon.icns` inputs with source-to-artifact provenance and byte-identity
  checks, or isolate `actool` in `macos-host` as a recorded deviation in
  [decisions.md](decisions.md) — rather than silently falling back or
  leaving release reproducibility open indefinitely. Budget: `0.80×` warm /
  `1.10×` edit wall and CPU.
- **Authoritative repository checks and [hk](https://hk.jdx.dev) retirement
  (M8):** Replace the stale 21-gate count with a bidirectional conformance
  inventory covering **every** step and hook in
  [`.config/hk.pkl`](../.config/hk.pkl) (110 defined `steps` via `pkl eval`,
  111 with the hook-only `conventional-commit` check, plus the hook-only
  `gitleaks-outgoing`/`PushScan.ts` and `check-all` entries), explicitly
  classifying `Sealed` offline gates vs. network/host gates (`lychee`,
  `osv-scanner`, nested-sandbox integration tests). Fix
  [Checks.ts](../packages/isomer/src/Checks.ts) to hash each check's full
  matched repository file closure (not just `changedFiles`), run autofixers
  as pure `Sealed` actions with drift-checked atomic write-back, and
  **fail closed on partially staged files during autofix**: never write back
  partially staged content — run check-only without write-back, or require
  clean staging (index equals worktree) before any autofix, surfacing drift
  as a failure. Evaluate `pre-commit` from the complete Git index tree
  (`git write-tree` / blob OIDs, no `git stash`). Add an **independent
  full-gate oracle** that compares actual `hk` execution against Isomer's
  selection on identical index snapshots, shadowing at least 50
  pre-commit snapshots and 25 pre-push snapshots over at least 14 days with
  zero misses and zero wrong skips; the pre-commit latency budget is p95
  `≤1.0×` and p99 `≤2.0×` current `hk` wall time on identical snapshots.
  After `hk` retirement, host/network gates (`lychee`, `osv-scanner`,
  nested-sandbox integration tests) run through the named
  `universe checks --host` runner (a `checks` subcommand in
  [apps/cli-universe](../apps/cli-universe) backed by
  [Checks.ts](../packages/isomer/src/Checks.ts)), never as `Sealed` actions.
  Cut over only after approval, keeping `--fresh` as the escape hatch.
  Budget: `0.80×` warm / `1.10×` edit wall and CPU.
- **M9 · Full provider breadth, pure dotfiles and merged JSON settings:** Expand
  `MiseImporter` to cover remaining device backends (and explicitly declare
  ownership for `brew-cask:`, `mas:`, `bootstrap.files` and
  `bootstrap.remote`), migrate templated dotfiles to pure Isomer-generated
  artifacts, and model `merge = true` runtime-mutated JSON settings via
  declarative partial-JSON key reconciliation. Define JSONC handling (for
  example Zed settings): preserve comments and formatting, edit only managed
  key paths, and fail closed on unparsable JSONC. Record a managed-key
  ledger in each receipt (key path, prior absence or value, base digest) and
  perform CAS drift checks against the expected base before any write,
  failing closed on intervening user edits. Budget: `0.80×` warm / `1.10×`
  edit wall and CPU.
- **M10 · Recoverable device convergence and `mise` activation retirement:**
  Specify a durable per-resource convergence saga in
  [Activation.ts](../packages/isomer/src/Activation.ts) and
  [Composition.ts](../packages/isomer/src/Composition.ts) (retaining the
  previous rollback generation by default) with a durable saga WAL recording
  intent before and outcome after each external effect; absence-vs-value
  `defaults` snapshots so rollback distinguishes a deleted key from a value;
  conditional rollback that verifies the expected-before state and never
  blindly overwrites intervening user edits or self-updated `.app` bundles;
  and safe LaunchAgent restart ordering that protects
  [`openpgp-card-ssh-agent`](https://codeberg.org/openpgp-card/ssh-agent)
  (quiesce dependents and avoid interrupting active card-backed signing
  sessions). Cover symlink generations for `$HOME` dotfiles and `bin/`,
  atomic same-volume swaps for Isomer-owned `~/Applications/*.app` versus
  version/signature floor checks for self-updating apps (with running-app
  checks and LaunchServices refresh), and diff-only reconciliation with
  prior-value rollback for LaunchAgents and macOS `defaults`. Define a
  fresh-machine bootstrap source for the first Isomer binary (a pinned,
  signed and digest-verified release or documented installation path)
  before live cutover, and unify `owner.blood` `gc_root` registration for
  activation generations, prefix references, lock scopes and offline pins
  before live `$HOME` cutover. Prove fresh bootstrap, interrupted upgrades
  and TCC continuity in a clean [Tart](https://tart.run) macOS VM before live
  cutover. Budget: `0.80×` warm / `1.10×` edit wall and CPU.
- **Deferred beyond local v1 closure:** Multi-host / remote execution
  transport ([Remote.ts](../packages/isomer/src/Remote.ts) pure rules stay
  intact while remote design is deferred), Windows backends, dynamic
  continuation replay and `Scope` primitives
  ([isomer-contracts.md](isomer-contracts.md)), general PubGrub solving,
  full-source Guix compiler bootstrap, and hardware power-loss durability
  certification.

### Cargo decides native package freshness (2026-12-29)

Retire the [package prediction](isomer.md#external-package-installation)
as a candidate for skipping [Cargo](https://doc.rust-lang.org/cargo/).
An input outside the selected directory changed the binary without
changing the prediction. Checking the selected inputs also exceeded
the CPU budget on both hosts. Keep the experiment reproducible.
Compare verified outputs after the native build to decide whether
downstream work is necessary. A new unit needs authoritative input
evidence, independent clean comparisons and its own cost measurement
before considering delegation.

### Ship one executable per host (2026-12-28)

Embed the JavaScript runtime and bundled [Effect](https://effect.website)
program in the [Isomer](../packages/isomer) Blood executable alongside
[Turso](https://turso.tech/). Keep mutable state in
a private local directory. This lets the first installation work offline
and leaves one owner responsible for [publication and recovery](isomer-design.md#storage-and-execution-contract).
Keep runtime selection behind the [request boundary](isomer-design.md#one-executable-per-host)
until the real bundle passes on each host. Remote object storage and
result discovery remain independent extensions.

For the first executable tool, run an import-free [WebAssembly](https://webassembly.org/)
module in a [restricted child](../packages/isomer/src/transform.blood)
using [Wasmi](https://github.com/wasmi-labs/wasmi). Reusing the engine
binary preserves single-file distribution. The child gets bounded data
and a fuel budget. The parent keeps the database and can reject a partial
reply after a trap or process exit. Qualify native toolchains separately.

### Bootstrap from an empty seed (2026-12-28)

Keep [the bootstrap entry point](../packages/isomer/src/bootstrap.blood)
independent of the library it builds. Every full request asks
[Cargo](https://doc.rust-lang.org/cargo/) to
validate its inputs. The [build owner](../packages/isomer/src/Build.ts)
sets `SOURCE_DATE_EPOCH=0` because [Turso](https://turso.tech/) otherwise
embeds a checkout revision or the current time in its archive. Blood also
produced different binaries when compiler state survived source edits.
Partition compiler state by input content and check against [a clean build](../packages/isomer/src/Build.integration.ts).
Keep the previous products active until the new bindings pass verification.
[Stored snapshots](../packages/isomer/src/protocol.blood) include the
engine digest in their keys. An owner can outlive a rebuild, so [the client](../packages/isomer/src/entry.blood)
also checks the engine identity on every shared reply.

### Verify native reuse before omitting compiler calls (2026-12-28)

**Partly superseded** by [separate output proofs](#choose-the-smallest-supported-build-operation-2026-12-29).
The shared input inventory remains necessary.

Use a [local receipt](../packages/isomer/internals.md#when-blood-runs) for
the two Blood builds together. The module map omits linker inputs. A
successful workspace check alone cannot establish the identity of a
linked product. A declaration added outside the mapped dependencies changed
both native images in independent builds. Keep workspace production sources
in the digest. Exclude only the [verified default test batch](../packages/isomer/internals.md#when-blood-runs).
Require a known layout, immutable tool installations and
exact product evidence. Retain one compiler partition to bound growth
across edits. A revert can therefore require compilation.

Keep Cargo in the loop. It accepted a syntax error with the source timestamp
restored. Validate the two local roots independently against Cargo's
dependency files and require a rebuild when the content evidence is missing.
Use a private intermediate directory to keep targeted invalidation local.
An environment dependency declared in Rust can silently disappear when its
declaration is removed. The [driver](../packages/isomer/src/bootstrap.blood)
therefore owns the additional checks.

Share Cargo validation only when a [waiting owner](../packages/isomer/src/Build.ts)
observes a new completion during its own request. Stable inputs across
overlapping requests let both clients rely on the same toolchain verdict.
Only the live owner can publish it. Otherwise a surviving writer could
grant a hit after the caller died and configuration changed. Local receipts
alone cannot justify skipping transitive dependency resolution on the next
standalone request.

The native writer must own its lock through completion. Killing the parent
can leave a compiler running. Serialize writers independently and reject
a delayed request before it can overwrite a newly active slot. Treat all
native receipts and Blood compiler state as provisional until the owner
acknowledges native success. A surviving writer can see edits after its
caller dies and associate the new output with the old input key. Keep the
[clean rebuild](../packages/isomer/src/Build.integration.ts) independent
of this decision and measure actual avoided invocations and cost separately.

### Choose the smallest supported build operation (2026-12-29)

Track the [smallest observable change](isomer-incrementality.md) and select
the smallest operation the tool can execute correctly. Choose separately for
each dependency whether to consume a verified product, delegate to a driver
or construct it from source. Widen to the enclosing authorized operation
when evidence is incomplete. Keep native membership and dynamic scheduling
with the owning tool until an independent control justifies replacing them.

The [bootstrap](../packages/isomer/src/bootstrap.blood) validates Rust
imports per service. Blood emits a header and library together and builds
the engine separately. Verify those output groups independently against
the same production inputs. Losing the engine alone gives no reason to
rebuild a verified library. Changing a production source still invalidates
both current proofs. Publish the two proofs together so a failed attempt
cannot authorize a partial result.

Limit [native restoration](../packages/isomer/internals.md#when-blood-runs)
to the existing two generation slots. An exact revert can recover both
products without retaining another compiler database. Require the saved
proofs to match at the compiler's output paths. Never reuse the old Rust
emitter or treat a slot hit as authorization to skip checking the bindings.

### Run owner tests directly (2026-12-22)

[hk](https://hk.jdx.dev) selects files. [Repository policy](../packages/repository-policy)
groups them by owner for direct tests with [mise](https://mise.jdx.dev) tools.
Use each package's native build system to resolve and build its dependencies.

Until another user joins, migrate the single deployment and its callers
together. Remove superseded interfaces in the same change. Keep reusable
packages independent of each user and device, and preserve data on failure.

### Share the Blood grammar (2026-12-24)

Pin the [Blood parser source](https://github.com/anomalyco/tree-sitter-blood)
once in the [repository policy manifest](../packages/repository-policy/package.json).
The [generator](../packages/repository-policy/src/Grammars.ts) projects that
revision into [Zed](../packages/zed-blood/extension.toml) and
[Neovim](../packages/neovim/files/nvim/rocks.toml) so their parsers stay in
sync. Run `mise run repository-policy:grammars` to check the revision and
the generated queries. Append `-- --write` to refresh them.

### Generate Effect services from Blood (2026-12-23)

**Partly superseded (2026-12-28).** Both service and schema generation now
use [Oxc](https://oxc.rs) in Rust. The [Blood deriver](../packages/blood-effect/src/declaration.blood)
returns typed declarations for canonical JSON. The [schema emitter](../packages/blood-effect/src/declarations.rs)
validates references and constructs syntax nodes. This replaces source assembly
in Blood and the separate TypeScript printer session. The
[Isomer client](../packages/isomer/src/Protocol.ts) decodes the native tags directly.
For the reverse direction, [derive Blood imports](../packages/blood-effect/src/imports.rs)
from selected Rust exports. Keep the pointer roles the ABI cannot express
in the [bootstrap](../packages/isomer/src/bootstrap.blood). Record the
source, input digest and regeneration command on generated Isomer files.

**Tool selection (2026-12-29).** Pass the Swift installation that
[mise selected](../mise.toml) to the [header reader](../packages/blood-effect/src/Generate.ts).
Repeating the lookup in every process cost more than parsing the header
in the [bindings comparison](isomer.md#step-1). Keep the same selection
for direct and cached generation. A caller without a selection still asks
mise. An unusable selected installation fails generation. Switching to
an arbitrary Clang on the caller's search path could change the declarations.

For existing compiler headers, [ABI generation](../packages/blood-effect/src/abi.rs)
uses Clang declarations and the exact C names exposed by Bun. A per-function
Blood deriver can inspect annotated functions but requires registration and
does not describe the compiler-supplied runtime exports in the header.
The native typed array constructor determines both the scalar element type
and the exact conversion check. [The integration test](../packages/blood-effect/src/Generate.integration.ts)
checks these mappings against a compiled library.

[Generated TypeScript](../packages/blood-effect/src/TypeScript.ts) passes
through [Oxfmt](https://oxc.rs/docs/guide/usage/formatter) and
[oxlint-effect](../packages/oxlint-effect) in memory before any output is
replaced. Using the destination filename preserves filename-sensitive checks.
The [hooks](../.config/hk.pkl) also run JavaScript plugins and type-aware
rules that the native linter cannot execute.

Keep each native signature in its Blood `@export` declaration. The compiler
already emits the C header for the exact library it builds.
[The generator](../packages/blood-effect) reads that header with
[Clang](https://clang.llvm.org/). [The emitter](../packages/blood-effect/src/service.rs)
builds and prints the syntax tree for the entire Effect service, including
[Bun FFI](https://bun.sh/docs/runtime/ffi) calls and slice lengths. This
keeps one signature table and lets the compiler handle escaping and
expression grouping. The
[shared runtime](../packages/blood-effect/src/Runtime.ts) handles thread
registration and traps. The header gives no meaning to integer status codes,
so the library that exports each function defines how to interpret its result.

### Git hook scope (2026-12-14)

[Git](https://git-scm.com/docs/githooks#_pre_push) supplies every proposed ref
update. The [scanner](../apps/cli-universe/src/PushScan.ts) uses those object
IDs because local checkpoints can contain unrelated snapshots and a clean
final diff can hide a secret introduced and removed between commits.
[The hook](../.config/hk.pkl) passes the input as data and rejects incomplete
history. [Setup](../mise.toml) owns provisioning so that an unrelated app
update cannot interrupt a commit. The full verification gate stays local
until equivalent checks are enforced elsewhere.

### Formal verification coverage (2026-12-12)

Skipping directory sync and accepting an incorrect bundle identifier both
survived the original simulations. More random traces cannot detect a
missing assertion. The [verification gates](architecture.md#formal-verification)
therefore pair independent postconditions with finite enumeration, required
scenarios and deliberately invalid results. Seeded simulations exercise
longer sequences reproducibly in both runners.

The [signing library](../packages/sequoia-secure-enclave) delegates P-256
curve membership to [CryptoKit](https://developer.apple.com/documentation/cryptokit).
This keeps elliptic curve arithmetic in the platform implementation and lets
the Rust proofs focus on byte encoding, range checks and key identity.

## Machine configuration and distribution

These choices govern provisioning, upgrades and the apps we ship.

### Mac fleet deployment on demand (2026-12-30)

Any enrolled Mac can [reapply a peer's profile](../apps/device-zeus/README.md#reapply-a-peers-profile)
through [mise](https://mise.jdx.dev/bootstrap/remote.html). Even a remote
preview uploads a source directory. The [inventory](../apps/user-gkze/fleet/mise.toml)
selects a dedicated directory and excludes its contents so private edits stay
on their original machine. Advancing the signed checkout remains a separate
operation. Each connection requires the sender's hardware identity and a
pinned host key. No timer or standing sudo grant is required.

### Machine configuration: mise, not Nix (2026-11)

1. **[Nix](https://nixos.org) was considered first:**
   [nix-darwin](https://github.com/LnL7/nix-darwin) plus
   [home-manager](https://github.com/nix-community/home-manager), with and
   without flakes, including [Determinate Nix](https://determinate.systems). Its
   module system fits an "identities, profiles, devices" model well. Rejected
   for the Nix language itself: the goal is something statically and strongly
   typed, ideally interpreted to avoid a compile-before-run bootstrap problem.

2. **Typed build systems were researched:** [Bazel](https://bazel.build),
   [Buck2](https://buck2.build) and [Pants](https://www.pantsbuild.org) for
   granular build graphs,
   [Brioche](https://brioche.dev) for TypeScript-defined packages; Nix for
   content-addressed, attested packaging. The goal was to combine TypeScript
   ergonomics, Nix-grade provenance and a fine-grained build graph. Nothing
   available today does all three.

3. **[Effect](https://effect.website) + [Snix](https://snix.dev/) + Buck2 was
   explored:** Effect as the frontend, Snix as the store, Buck2 as a builder in
   a custom stdenv. Findings: Snix has no macOS builder and isn't
   foundation-grade yet, and Buck2 inside a derivation only does cold builds.
   Farid Zakaria's
   ["One store, two frontends"](https://fzakaria.com/2026/10/17/one-store-two-frontends)
   (2026-10-17) and Jade Lovelace's
   [Snowydeer](https://github.com/MercuryTechnologies/snowydeer) point at the
   workable shape: run Buck2 outside the store against a content-addressed cache
   and project outputs as store paths.

4. **The "inverted design" was proposed, not adopted:** Effect 4 frontend
   generating Buck2 build files over a REAPI content store with [Sigstore](https://www.sigstore.dev)
   provenance (full layer table in [research.md](research.md#the-inverted-design)). It's a
   multi-month R&D track; [Zeus](../apps/device-zeus) needed something working now. It remains the
   natural place for Effect to grow into.

5. **SQL-style unit selection was sketched:** config units carrying attributes,
   with a device defined as a query over them ([Bun](https://bun.sh) with `bun:sqlite`, or
   [DuckDB](https://duckdb.org)). Dropped as overthinking.

6. **Decision: stay minimal.** [mise](https://mise.jdx.dev) and `mise bootstrap`; flat `apps/` and
   `packages/`; a device is a flat top-level app that composes packages through
   `conf.d` symlinks, and mise does the merging.

### Sparkle apps: a mise backend plugin, mise as the updater (2026-11-24)

- **Goal:** install apps that ship only a [Sparkle](https://sparkle-project.org) appcast (Town's desktop app
  first) as ordinary mise tools, `"sparkle:<app>" = { version = "latest",
  appcast = …, team_id = … }`, usable by any mise, not just this machine's.
- **A backend plugin, not a package-manager plugin.** Backend hooks receive
  each tool's options, so the feed URL, Team ID and bundle ID live in the
  config, not in a table inside the plugin. Versions get `created_at` from
  `pubDate`, so the 24-hour minimum release age applies, and `mise upgrade`,
  `mise outdated` and `mise.lock` work as for any tool. Not taken: a
  package-manager plugin (hooks see only `{ name, version }`) and a hand-pinned
  `macos-app:` entry per app (a SHA-256 bump for every release).
- **mise owns updates.** The install copies the app into the app directory
  (an app isn't a PATH tool, and a symlink into a versioned install directory
  would change path each release) and turns the app's own Sparkle updater off
  in its user defaults. Letting Sparkle update would leave mise's version
  stale and skip the release-age guard. `self_update = "true"` opts out.
  An install never replaces a newer build of the same app (an app that
  updated itself, or a newest build still inside the release age) unless
  `allow_downgrade = "true"`, and warns when the replaced app was running.
  A verified newer build satisfies the request so unrelated upgrades can
  continue. The [plugin](../packages/mise-sparkle) records the skipped
  version and observed build without claiming ownership of the app.
- **Trust like Sparkle, plus Apple's checks.** The first install checks the
  code signature, notarization, Team ID, bundle ID and that the bundle is the
  build the feed promised. Every install checks the archive's EdDSA
  signature against the installed app's key (or `ed_key`), as Sparkle does
  for an update. OpenSSL 3 verifies it: macOS's LibreSSL can't, and SHA-512 in
  the PUC Lua 5.1 that mise runs plugins on would take minutes for a large
  archive.
- **Reuse for XML and base64:** [distilled-lua](https://github.com/dmmulroy/distilled-lua)'s pure-Lua parser and base64
  (Apache-2.0), vendored because a plugin's code must ship inside it, pinned
  as `http:distilled-lua` and kept identical by an hk step. Not taken: mise's
  `html` module (an HTML5 parser: lowercases names and mishandles `<link>` and
  self-closing tags), and pattern matching written here.
- **Published from this repository, later.** Any mise can install a plugin
  from a signed packslip release of a monorepo subdirectory, so no separate
  repository is needed; the release workflow waits until the repository has
  CI. Until then devices load it from its directory through `[plugins]`.

### Un-notarized sparkle apps: pinned by certificate (2026-12-02)

- **Goal:** install [Nimbus](https://github.com/Dearonski/Nimbus) (a SoundCloud client) through the `sparkle`
  backend. Its author has no Apple Developer ID yet, so it is signed with a
  self-made certificate, has no Team ID and isn't notarized; the backend
  refused it, and the repository's rule asks for signature, notarization and
  Team ID.
- **Pin what the signer does have.** A `certificate` option (the SHA-256 of
  the signing certificate) stands in for `team_id`, and requires `bundle_id`
  and `ed_key` too. Every install checks the code signature, that
  certificate, the bundle ID, the build and the archive's EdDSA signature;
  replacing an installed app needs the same certificate. Only notarization
  (Apple's malware scan) is skipped, and declaring the option is the explicit
  decision to trust that author. Switch to `team_id` once the app is
  notarized.
- **Not taken:** the author's Homebrew tap (trusts the build with nothing to
  check it against, and the app's own Sparkle becomes the updater), and
  waiting for notarization.

### macOS SDKs: a mise backend plugin from Apple's Software Update catalog (2026-12-06)

- **Goal:** build Swift, Rust, and C CLI/daemon/library targets against a pinned
  Apple macOS SDK (`MacOSX*.sdk`) without `sudo` and without depending on the
  host's `/Library/Developer/CommandLineTools` or `/Applications/Xcode.app`.
- **Choice:** [`packages/mise-apple-sdk`](../packages/mise-apple-sdk) is a
  [mise](https://mise.jdx.dev) backend plugin (`apple-sdk:macos`) that queries
  Apple's public Software Update catalog (`swscan.apple.com`) and each Command
  Line Tools product's `.English.dist`, downloads `CLTools_macOSNMOS_SDK.pkg`,
  verifies Apple's cryptographic signature (`pkgutil --check-signature`
  confirming `Status: signed Apple Software` and the
  `Software Update` -> `Apple Software Update Certification Authority` ->
  `Apple Root CA` chain with pinned root SHA-256 fingerprint, plus catalog byte
  size and optional pinned `sha256`), unpacks `MacOSX*.sdk` without `sudo` via
  `pkgutil --expand-full` (running no installer scripts), and exports `SDKROOT`
  from `BackendExecEnv`.
- **Why `SDKROOT` without `DEVELOPER_DIR`:** `SDKROOT` paired with mise's
  `swift` toolchain and `clang`/`cargo` makes CLI, daemon, and library builds
  fully independent of the host SDK. Setting `DEVELOPER_DIR` to a minimal
  SDK-only prefix would break `xcrun` lookups for Xcode-only tools when full
  Xcode is also installed.
- **Remaining boundary:** `actool` and `ibtoold` (needed to compile `.xcassets`
  and `.icon` bundles in GUI apps such as
  [`packages/meerkat`](../packages/meerkat)'s `MeerkatApp`) still only ship
  inside full `Xcode.app` ([`packages/xcode`](../packages/xcode)).
- **Not taken:**
  - Relying on the host's `/Library/Developer/CommandLineTools`: drifts with
    macOS Software Updates, is not version-pinned per repo or lockfile, and
    requires interactive/privileged installation.
  - Shipping `CLTools_Executables.pkg` alongside the SDK: ~350 MB of duplicated
    compilers when mise already pins `swift` and `clang`/LLVM toolchains, and
    still does not provide `actool` or `ibtoold`.
  - Parsing the 7 MB `.sucatalog` with `plutil -convert json`: `plutil` rejects
    XML plist `<date>` elements when converting to JSON; a focused pure-Lua
    plist scanner skips non-`CLTools_` products in milliseconds and parses
    matching products structurally with zero extra runtime dependencies.

### Monocode from a personal fork (2026-12-18)

- **Goal:** run Monocode Native from [`gkze/monocode`](https://github.com/gkze/monocode)
  (upstream [`hardbeat920/monocode`](https://github.com/hardbeat920/monocode)
  plus personal patches on `gkze/patches`) instead of upstream's notarized
  `native-v*` previews.
- **In [`apps/user-gkze`](../apps/user-gkze), removed from
  [`packages/coding-agents`](../packages/coding-agents).** A fork is one
  person's choice, as with
  [OpenCode's fork](#opencode-from-a-personal-fork-in-the-user-app-2026-11-26).
  Both builds share bundle ID `dev.usemono.gpui` and the same
  `Monocode Native.app` path, so only one may be declared; the package no
  longer offers upstream's.
- **A hash-pinned `macos-app:` entry on a `fork-v*` prerelease,** like
  Magpie: built locally from a clean checkout of the fork's commit and
  published with a `SHA256SUMS` file; the pin is the release asset's digest.
  The upstream updater endpoint is compiled in only by upstream's release
  workflow, so the fork build never self-updates and mise owns the version.
- **Trust:** ad-hoc signed and not notarized (the documented exception for
  personal forks); no Team ID. Not taken:
  - Keeping upstream's entry and overriding it from the user app: it relies
    on `conf.d` merge order for one key, with two declarations to keep apart.
  - Installing the local build by hand: nothing records or reproduces it.

### Fork desktop app, upstream CLI for OpenCode (2026-12-18)

- **Goal:** run only the fork's desktop app, OpenCode Dev from
  [`gkze/opencode`](https://github.com/gkze/opencode), and drop upstream's
  `opencode-desktop` cask and its OpenCode (Rune) app
  ([reversing that entry](#opencode-rune-hash-pinned-no-appcast-feed-2026-11-28)). Reverses the app half of
  [the entry below](#opencode-from-upstream-2026-12-17); its CLI half stands.
- **Upstream's app is removed, not kept beside it.** Fork builds have their own
  bundle ID (`io.github.gkze.opencode`) and data folder, so the two could
  coexist, but one OpenCode app is wanted. The CLI stays upstream's: the fork
  would install the same `opencode` binary.
- **In [`apps/user-gkze`](../apps/user-gkze)** as a hash-pinned `macos-app:`
  entry, like the fork's other apps: a fork is one person's choice.
- **It updates itself from the fork, not upstream.** The fork's release patch
  (`Patch-Id: fork-release-desktop`) replaces the updater's feed with the
  fork's `releases.atom` and checks each download against the release's
  `SHA256SUMS` and a `.zip.size` sidecar. So the pin only matters for a fresh
  install. Trust is as [before](#opencode-from-a-personal-fork-in-the-user-app-2026-11-26):
  ad-hoc signed, not notarized, guarded by the asset digest.

### Meerkat surface coverage (2026-12-16)

[Meerkat](../packages/meerkat) publishes a
[capability matrix](../packages/meerkat/Capabilities.md) from a
[shared catalog](../packages/meerkat/Sources/MeerkatIPC/SurfaceCatalog.swift).
The [CLI tests](../packages/meerkat/Tests/CLITests/SurfaceTests.swift) and
[protocol tests](../packages/meerkat/Tests/MeerkatDaemonTests/MCPTests.swift)
compare registrations against the catalog. The
[macOS CI job](../.github/workflows/meerkat.yml) runs these tests.

[Model Context Protocol](https://modelcontextprotocol.io) clients can prepare
drafts and take bounded measurements. Recording requires a separate grant and
respects observation policy. Executable installation, service registration,
credentials and authorization stay under local control because delegating them
could let a client expand its own authority.

### Meerkat releases from the monorepo (2026-12-12)

[Meerkat](../packages/meerkat) shares the workspace toolchain and build
libraries. Its [release workflow](../.github/workflows/meerkat.yml) tags the
exact commit that supplied those inputs as `meerkat/v<version>`. A separate
writable repository would also need a projection of the shared dependencies
and a policy for synchronizing changes. The
[original releases](https://github.com/gkze/meerkat/releases) remain available
at their existing URLs. The [release planner](../packages/meerkat/Tools/ReleaseVersion/ReleasePlan.swift)
accounts for the last standalone version without recreating its tag here.

## Identity and credentials

These entries describe how people sign work and how programs obtain credentials.

### Identity: an OpenPGP tree on a YubiKey (2026-11)

- An offline primary key with signing, encryption and authentication subkeys on
  the card, instead of one SSH key per application. It gives one tree for git
  signing, SSH and encryption. SSH registrations need separate removal when
  a subkey expires or is revoked.
- The [combined SSH agent](../packages/openpgp-card) reuses the card service
  for PIN handling and the [Enclave library](../packages/sequoia-secure-enclave)
  for Touch ID. Advertising separate identities lets the client select the
  next key after refusal. The agent never substitutes a different signing key.
- Sequoia (`sq`, `oct`) instead of GnuPG, whose `scdaemon` would also take
  exclusive control of the card.
- The card's KDF PIN hardening stayed on. The stock SSH agent and `oct-git`
  couldn't handle it, so both run from patched forks until the fix is
  released upstream.
- Touch policy is Cached for every key, decryption included, accepting a
  15-second window for convenience.
- SSH host trust: trust on first use by default, with GitHub's keys pinned from
  its HTTPS API.

### Secure Enclave signing: a sequoia key store backend (2026-11-24)

- **Goal:** sign with Touch ID, including with the lid closed and a Touch ID
  keyboard attached, without touching the YubiKey. Touch ID can't satisfy the
  card's touch policy, so the key has to live in the Mac's Secure Enclave.

- **Certified under the offline primary,** as a P-256 signing subkey (the
  only signing curve the Secure Enclave has), one per Mac. Expiry and
  revocation stay with the single root. Not taken: a standalone SSH signing
  key per Mac (simpler, but outside the root's lifecycle), and a Touch ID
  prompt in front of the card with its touch policy off (enforced only in
  software). A certify-only second YubiKey holding the primary was weighed
  to avoid opening the backups for each certification; not adopted.

- **Shaped like Sequoia, so `sq` does the work** (reversed the same day). The
  first version was a standalone CLI in this repository, openpgp-enclave,
  that built and bound the subkey and signed. It was replaced with the shape
  Sequoia uses for keys held in hardware (TPM, PKCS#11), kept in this
  repository:
  - [`packages/sequoia-secure-enclave`](../packages/sequoia-secure-enclave): the device library and the
    `sq-secure-enclave` tool (Sequoia keeps these in their own repository,
    like `sequoia-cryptoki`; here they're a package);
  - [`packages/sequoia-keystore`](../packages/sequoia-keystore):
    Sequoia's key store imported at v0.7.2 with its history (a soft fork,
    below), with the [`secure-enclave`](../packages/sequoia-keystore/secure-enclave)
    backend beside `tpm` and registered for macOS;
  - `sq` built from crates.io against that key store through a Cargo
    `[patch]` in [`packages/openpgp-card/mise.toml`](../packages/openpgp-card/mise.toml),
    so `sq` itself needs no change.

  Then `sq key subkey bind` certifies the key (it asks the key store for the
  back-signature) and `sq sign` signs with it; only creating the key needs
  the separate tool. Not taken: separate repositories for the library and
  forks of `sequoia-keystore` and `sequoia-sq` (built and then dropped:
  universe is meant to be the last repository), and patch files applied at
  build time (they break when upstream moves the lines they touch).

- **Soft forks: upstream history spliced in with [Josh](https://github.com/josh-project/josh).** `josh-filter
  ':prefix=packages/<name>'` rewrites an upstream project's history to live
  under its package, and `git merge --allow-unrelated-histories` brings it
  in; our changes are ordinary commits on top. `log` and `blame` follow
  files back into upstream's commits; a later release merges against the
  real common ancestor; and `josh-filter ':/packages/<name>'` filters back
  out to upstream's own commits (same hashes), so a contribution is a branch
  upstream can merge as is. Rehearsed with `sequoia-keystore` v0.7.2:
  the round trip gave back upstream's `ffb3358`, and a test merge of
  upstream's newer `main` found that base. Not taken: `git subtree`
  (`log -- path` and `blame` stop at the import merge), git-filter-repo (the
  same history, with each update a manual re-filter), git-subrepo (squashes
  by design) and Copybara (syncs without sharing history).

- **CryptoKit's blob, not the keychain.** CryptoKit's `dataRepresentation`
  keeps a Secure Enclave key across runs in an ordinary file with no
  entitlement. A keychain-stored key needs `keychain-access-groups`, which
  needs an Apple Developer signing identity and provisioning profile.
  CryptoKit is Swift-only, so the device library carries a small Swift file
  that exports C functions, built and linked by `build.rs` through swift-rs.

- **Found by keygrip, like the TPM backend.** The Secure Enclave doesn't
  store OpenPGP's creation time, which the fingerprint covers, so the
  backend matches each key to its OpenPGP form in the certificate store.
  `sq-secure-enclave generate` adds a minimal certificate for the key so
  `sq` can find it before it is bound.

- **No Swift in this repository** _(reversed: Swift returned with
  [`packages/sequoia-secure-enclave`](../packages/sequoia-secure-enclave),
  [`packages/macos-tcc`](../packages/macos-tcc), and
  [`packages/meerkat`](../packages/meerkat), along with `swift-format`,
  `swiftlint`, and `swift-test` in [`.config/hk.pkl`](../.config/hk.pkl))_.
  Initially, the Swift moved with the device
  library, so universe's Swift tooling went with it until the first Swift
  package returned. One Cargo workspace stays at the root for the Rust crates.

- **mise stays the build front end.** Each language's own builder builds
  (Cargo, Bun), and mise provides toolchains and a few tasks. Revisit when
  several languages feed each other's builds, or affected-only testing,
  Linux builds or provenance become needs: then the Buck2 direction in
  [research.md](research.md), not an intermediate task runner.

### Sq's OpenSSL pin: one value, a launch check (2026-11-28)

`sq` is built from source against conda-forge OpenSSL and links that copy by
absolute rpath, so the pin and the build paths must agree.

- **One value.** The pin, `OPENSSL_DIR` and the rpath were three separate
  literals; a bump updated the pin only, and the next `mise upgrade` installed
  OpenSSL 4.1.0 and auto-pruned 3.6.5. That left a rebuild failing in
  openssl-sys and the already-installed binary dead at launch. `[vars]
  openssl_version` now feeds all three, so a bump is one edit.
- **The coupling stays, deliberately.** mise records no fingerprint of
  `install_env` and has no dependency edge from a tool to another tool's build,
  so nothing rebuilds `sq` when OpenSSL moves; the path also has to be
  hand-built, since `{{ tools[...].path }}` renders only in tasks and `[env]`
  entries with `tools = true`, not in `[tools]`. The conda layout
  (`installs/<name>/<version>`) is a fixed shape, and a bump is one edit plus
  `mise install --force cargo:sequoia-sq`.
- **Detected, not prevented.** hk's `sq-runs` step (macOS, `--slow`) runs
  `sq version`, which makes dyld resolve the rpath before `main()`. Checked
  against a copy of the binary with its rpath rewritten to `/nonexistent`: hk
  reports the dyld error and fails. Anything that strands the binary — an
  OpenSSL bump, a pruned install, a half-installed tool — fails the same way.
- **Not taken:**
  - `crypto-rust` for `sq`, which drops OpenSSL, the pin and the rpath
    entirely: Sequoia's RustCrypto backend is the one whose maturity is a
    question, and this binary signs commits. That is a decision about crypto,
    not about packaging, so it stays open rather than riding along with a
    dependency bump.
  - A bootstrap hook that rebuilds `sq` after OpenSSL is installed: mise fires
    no hook on a tool version change, so it would need a marker file recording
    the version `sq` was built against — more machinery than the one-line bump
    and `--force` install it saves.
  - A stable unversioned OpenSSL prefix for the rpath: it works, but it writes
    outside `installs/` and hides the version the lockfile pins.

### Secrets: paper roots, Infisical for operational secrets (2026-11)

- Secrets are tiered by what they recover, and each tier is unlocked only by
  the tiers above it:
  - **Memorized:** the password-manager and Infisical account passwords.
  - **Offline roots, on paper and the backup drives, never on a computer:**
    the [1Password](https://1password.com) Emergency Kit (its Secret Key, without the account
    password), [Infisical](https://infisical.com)'s MFA recovery codes, the sealed passphrase copy and
    the revocation certificate from the [identity policy](../apps/user-gkze/identity/POLICY.md). A recovery kit can't
    live only in the system it recovers.
  - **Infisical:** API keys and other machine and developer secrets, in a
    personal account (not the employer's) so they outlive any one device.
    1Password keeps human logins.
  - **In use:** a secret exists only in the environment of the one command
    that needs it (`infisical run -- <cmd>`). It's never exported from shell
    startup, where every process (coding agents included) would inherit it,
    and never written to files or the repository. The repository holds only
    project IDs and secret paths.
- The 1Password CLI (`op`) is installed for scripting human logins and
  1Password's own tooling; it unlocks through the desktop app (Touch ID), not
  a stored token. It comes from `aqua:1password/cli`, not mise's default
  `vfox` plugin for `op`, so the lock holds checksums, at an exact version
  because aqua can't list 1Password's releases. Machine secrets still go
  through Infisical.
- Infisical encrypts secrets on its servers, with a root key it holds, so
  Infisical Cloud could read them; 1Password is zero-knowledge. That's
  accepted for rotatable tokens, and it's why the offline roots stay off it.
  Infisical is open source and can be self-hosted, so the cloud is
  replaceable.
- Not taken:
  - macOS Keychain or Passwords: tied to Apple, and Linux is a target.
  - [sops](https://getsops.io) or [age](https://age-encryption.org) files in the repository, encrypted to the YubiKey: sops
    calls GnuPG (this setup uses Sequoia), git history keeps every old
    encrypted copy so a leaked token can't really be removed, and a public
    repository lets anyone store the files and try to decrypt them later.
    Kept in mind as a fallback for secrets needed before Infisical is
    installed.
  - Agent Proxy, Infisical's credential proxy: deprecated in favor of Agent
    Vault. Agent Vault swaps the real key into an agent's outgoing requests
    so the agent holds only a placeholder. It's worth piloting, but it
    protects nothing while agents run as the same user as the CLI login (see
    [roadmap.md](roadmap.md#next)).

### Baseten's key: keychain and mise env (2026-11-28)

- `BASETEN_API_KEY`, which the device's `baseten-cli` reads, comes from the
  login Keychain into every activated shell: mise's `[env]` renders
  `/usr/bin/security find-generic-password -s baseten-api-key -w` on each
  config load, with `redact = true` so mise's own output shows `[redacted]`.
  The Keychain item is seeded once per machine from 1Password
  (`op://Employee/baseten-api-key/credential`); no value is written to the
  repository, a dotfile or an environment file.
- This is a deliberate exception to "a secret exists only in the environment
  of the one command that needs it" and to "not taken: macOS Keychain", both
  above. The key is employer-issued and rotatable, `baseten-cli` reads it from
  the environment, and the CLI is a global tool rather than a project
  dependency, so wrapping every invocation in `infisical run` was rejected.
  The cost is the Linux target: this entry belongs to [`apps/user-gkze`](../apps/user-gkze) and a
  Linux device would need its own source. See the later
  [shared agent decision](#shared-keychain-agent-2026-12-14).
- Not taken: `infisical run -- baseten …`, which keeps the per-command rule but
  has to wrap every invocation; fnox's 1Password provider, which hands a key
  only to tasks that list it but is still experimental in mise, and this key
  is needed by an interactive CLI, not a task.
- Widened (2026-12-06) to GUI apps: fx's custom Baseten provider reads the
  same variable, and a coding-agent app started from the Dock runs fx without
  any shell, so fx failed with its Vercel AI Gateway sign-in error. The
  `baseten-env` LaunchAgent in
  [`apps/user-gkze`](../apps/user-gkze) reads the Keychain item at login
  and runs `launchctl setenv`, so every app in the login session can read the
  key, and the value sits briefly in `launchctl`'s argv. Not taken: an
  `environment.d` entry, which `xdg-env` would publish but which would put the
  value in a file.

### Shared keychain agent (2026-12-14)

[The user config](../apps/user-gkze/mise.toml) extends the Baseten exception to
[DeepSeek](https://api-docs.deepseek.com/) and [Particle](https://particle.ai).
Activated shells get redacted `DEEPSEEK_API_KEY` and `PARTICLE_API_KEY`
entries, empty if an optional item is missing.
The `credentials-env` LaunchAgent replaces `baseten-env` and looks up each
key independently so one missing item cannot block the others. Only service
names belong in configuration. Every app started in the session can inherit
all keys, and each value briefly appears in `launchctl` arguments.
Keep other secrets scoped to their consumers.

### Cloud drive tokens: rclone's config encrypted, keychain password (2026-11-28)

- [rclone](https://rclone.org) ([`packages/cli-tools`](../packages/cli-tools)) stores each remote's OAuth token in
  `$XDG_CONFIG_HOME/rclone/rclone.conf` and writes refreshed tokens back to
  it, so the token can't live in Infisical and reach rclone through
  `infisical run`. Instead the config is encrypted (`rclone config
  encryption set`), and `RCLONE_PASSWORD_COMMAND` (in [`apps/user-gkze`](../apps/user-gkze))
  reads the encryption password from the login Keychain (service
  `rclone-config`) with `/usr/bin/security` each time rclone opens the
  config. Only the command is exported; the password reaches rclone alone.
- This extends the Keychain exception taken for Baseten's key, above: the
  password is random, generated once per machine, and recoverable by signing
  in to Google again, so it isn't kept anywhere else. The cost is the same:
  a Linux device needs its own password source.
- Not taken:
  - A plain `rclone.conf`: the token would sit in a file.
  - 1Password (`op read`): only an employer account is signed in on this
    device, and personal tokens don't belong there. Revisit if a personal
    1Password account is added.

## Search and storage

Follow the design from session search to a reusable archive.

### Session search: Antfly and a Blood program (2026-12-22)

[`packages/autobrain`](../packages/autobrain) indexes past agent sessions for search
by words, SQL and graph, as the first source of a wider index of personal data.

- **[Antfly](https://github.com/antflydb/antfly)** holds full text, SQL, graph
  and vectors behind one local server, so one store answers every kind of
  question and later sources become more tables.
- **Partly superseded** by [Blood across the repository](#blood-across-the-repository-2026-12-23).
  We first tried Blood in Autobrain and
  [its libraries](#blood-libraries-as-packages-of-their-own-2026-12-23).
  We still pin the compiler in [`mise.toml`](../mise.toml) because releases
  can break compatibility.
- **Blood's own `sql` package, not an ORM of ours.** It derives typed tables
  and rows from structs. Only what is particular to Antfly is written
  here. Its `Db` service is left out: it needs transactions, which Autobrain
  does not use, and its errors drop Antfly's explanation.
- **The index can be deleted and rebuilt** from
  [an archive](#autobrain-an-archive-and-parts-that-can-be-replaced-2026-12-23).
- **The admin password** follows
  [rclone's](#cloud-drive-tokens-rclones-config-encrypted-keychain-password-2026-11-28):
  random, generated on the machine into the login Keychain, and read by a
  command. Losing it costs a rebuild of the index.
- **No semantic search yet.** Every embedder Antfly supports is a cloud service
  or a model download, and which one to use is still open
  ([roadmap.md](roadmap.md#open-decisions)).

Not taken: indexing tool input and output (most of the bytes, and where secrets
concentrate), and a separate progress file (it could disagree with what is
stored; each item records its own revision).

### Autobrain: one model for every source (2026-12-22)

[`packages/autobrain`](../packages/autobrain) is to index more than sessions, so what
it stores is the same for every source: items, their texts, and links
([the model](../packages/autobrain/README.md#the-model)). It was checked against each
kind of data that is planned:

| Kind         | Texts                 | Links                      | Changes over time |
| ------------ | --------------------- | -------------------------- | ----------------- |
| Session      | messages              | parent session, files      |                   |
| Commit       | message               | files                      |                   |
| Repository   | description, readme   |                            | stars             |
| X post       | post                  | thread, addresses it names | metrics           |
| Web page     | content               | site, addresses it names   | whether it works  |
| Product      | description           | brand                      | price             |
| Linear issue | description, comments | project, addresses         | state             |

- **Sessions and commits are built; the rest is not.** Two things the others need
  wait for the first source that has them, since each only adds to what is stored:
  a `mentions` link for addresses, as a second graph index, which also covers rows
  stored before it; and a table of observations (item, name, time, value) for what
  changes over time.
- **Commits were the second source** because they share files with sessions, so
  the graph joins the two. Markdown notes would only have tested the texts.
- **The index is a view, not the record.** What a source cannot give again, such
  as yesterday's star count, must be kept outside it before it is indexed.
- **A table per source** was not taken: every search, filter and link would be
  written once for each. **One table of loose attributes** was not taken either:
  columns would lose their types.

### Autobrain: an archive, and parts that can be replaced (2026-12-23)

[`packages/autobrain`](../packages/autobrain) is cut where another choice is likely:
[sources, secret scanner, archive and index](../packages/autobrain/README.md#the-parts).

- **An archive of its own**, because agents delete transcripts, which left
  [Antfly](https://github.com/antflydb/antfly) with the only copy. Now Antfly
  holds nothing that cannot be made again. It costs a second copy, already
  without its secrets and tool output.
- **A compressed file per item**, because each can be replaced whole, copied by
  any backup and read without autobrain. Not taken: Blood's `bsqlite`, an SQLite
  written anew that is too young to hold the only copy; an append-only log,
  which keeps every revision of a session that grows and so needs compacting;
  and Git, which would never let a secret found later be removed.
- **Only the latest revision of an item is kept**, which suits what is written
  once or only grows. It would lose measurements that a source gives only for
  today, such as a repository's stars. The first source with those adds an
  append-only record of observations (item, name, time, value) beside
  `archive/items`, not only in the index, and a new measurement is not a new
  revision of its item.
- **The embedder is behind the index, and needs no code yet.** Antfly calls any
  server that speaks OpenAI's embeddings API, so an engine is an address and a
  model name in its configuration. Changing the model means embedding
  everything again.
- **No parts for files, processes or the terminal.** Blood's own services cover
  them, and no other choice is in view.
- **No deletion.** Nothing removes an item that its source no longer has. The
  first source where that is wrong, such as email, has to say so.

### Blood libraries as packages of their own (2026-12-23)

[Blood](https://blood-lang.org) is new, so [Autobrain](../packages/autobrain) had code
that a library should own. What is not particular to Autobrain is now a package
beside it, and Autobrain uses Blood's own packages wherever one fits.

- **Named for what they do, not for Blood,** by the rule to
  [colocate by module](../AGENTS.md#layout). Code for one of them in another
  language would go beside the Blood code.
- [JSON Pointer](../packages/json-pointer) addresses values independently of
  [JSON Schema](../packages/json-schema). Compile repeated payload checks
  with the [native engine](../packages/json-schema/src/native.blood).
  Keep the
  [Sourcemeta CLI](https://github.com/sourcemeta/jsonschema) for dialect-aware
  evaluation, resolution and bundling. A process per call costs startup time
  and temporary files. It lets the same implementation validate our repository
  schemas and serve the library. The
  [conformance tests](../packages/json-schema/README.md#verification) caught
  internationalized hostname failures in 17.3.3 that 17.3.4 resolves.
- [Schema types](../packages/schema-types) maps the supported schema shapes to
  [Blood declarations](../packages/blood-source). Keeping these separate lets
  any source use the renderer and lets schemas that have no direct Blood
  representation still participate in validation.
- [Generate HTTP clients](../packages/openapi-blood) from a bundled
  [OpenAPI contract](../packages/openapi) and share the
  [wire runtime](../packages/http-serialization). Keeping the original schema
  allows validation even where a static type can only represent arbitrary
  JSON. Exercise the generated transport against the pinned server before
  changing the higher-level table and graph interfaces.
- **Keep ambiguous wire values.** A union branch can share its JSON shape
  with another branch. [Typed alternatives](../packages/schema-types/src/unions.blood)
  give callers a choice when constructing a value. On receipt, preserve
  unresolved values and let the caller inspect each candidate. The
  [response decoder](../packages/openapi-blood/src/response.blood) retains
  original headers and bytes even after a successful decode. This costs
  memory. For long streams use the [streaming readers](../packages/http-serialization/src/stream.blood)
  or a [single-use HTTP/2 exchange](../packages/http-serialization/src/duplex.blood).
- **The Antfly version is the client's,** since the client is written and tested
  against one. Autobrain keeps its server's data, password and LaunchAgent.
- **[An Antfly client](../packages/antfly), typed but not an ORM.** Rows,
  filters and graph walks are checked against the declared columns. Joins,
  relations and transactions are absent, because nothing here needs them. Vector
  search waits for [an embedder](roadmap.md#open-decisions).
- **[An MCP server](../packages/mcp)** on Blood's `jsonrpc`. It speaks the
  protocol with and without a handshake, since
  [Claude Code](https://claude.com/product/claude-code) and
  [Codex](https://openai.com/codex/) use the new one and other apps still the
  old.
- **[A chunker](../packages/chunk)** on Blood's `md`. It takes the measure
  as an argument, so a change to a model's tokens is not a change to it.
- **Autobrain answers agents itself** (`autobrain mcp`), with whole passages,
  items and what is linked to them. Antfly's own MCP server knows only tables,
  and stays for SQL.
- **Bulk work logs in with a key that lasts a day at most,** and is deleted when
  the work ends or fails, because Antfly checks a password a hundred times more
  slowly. It is only ever in memory.
- **Not taken: Blood's `git` package.** On eight real repositories it found the
  same commits as Git wherever it finished, but took 6 to 80 times as long, and
  it needs foreign code and ten grants. **Nor `walk`,** which needs foreign code
  to replace fifteen lines.
- **Running a program with piped input is a function in Autobrain,** not a library:
  it is ten lines, and Git and [gitleaks](https://github.com/gitleaks/gitleaks)
  are its only users.

## Superseded decisions

These entries preserve the reasoning at the time.
Follow the replacement link for current practice.

### OpenCode from upstream (2026-12-17)

**Partly superseded** on 2026-12-18. The CLI stayed upstream.
For the desktop app, see
[Fork desktop app, upstream CLI for OpenCode](#fork-desktop-app-upstream-cli-for-opencode-2026-12-18).

- **Goal:** run upstream [`anomalyco/opencode`](https://github.com/anomalyco/opencode)'s
  own CLI and desktop app, and drop the personal fork (reverses
  [the entry below](#opencode-from-a-personal-fork-in-the-user-app-2026-11-26)).
- **In [`packages/coding-agents`](../packages/coding-agents),** not the user
  app: upstream builds are nobody's fork. The CLI is mise's registry `opencode`
  (the `github:` backend on upstream's releases, with GitHub attestations
  verified and recorded in `mise.lock`), behind the default 24-hour release
  age. Upstream builds keep their self-updater, so
  `OPENCODE_DISABLE_AUTOUPDATE=1` in the package's `environment.d` leaves the
  version to mise. The app is the `opencode-desktop` cask: notarized, Team ID
  5NZ4Q7NXJ4 (Anomaly Innovations, Inc.), bundle ID `ai.opencode.desktop`,
  self-updating.
- **Kept in [`apps/user-gkze`](../apps/user-gkze):** the Catppuccin theme
  files, a personal preference that upstream reads through the same
  `OPENCODE_CLI_CONFIG_CONTENT`.

### OpenCode from a personal fork, in the user app (2026-11-26)

**Superseded** on 2026-12-17 by [OpenCode from upstream](#opencode-from-upstream-2026-12-17).

- **Goal:** run OpenCode's CLI and desktop app from [`gkze/opencode`](https://github.com/gkze/opencode)
  (upstream [`anomalyco/opencode`](https://github.com/anomalyco/opencode) plus personal patches, rebased and built
  nightly by the fork's CI) instead of upstream's builds.
- **In the user app, not [`packages/coding-agents`](../packages/coding-agents).** A fork is one person's
  choice and its forge path names them, so [`apps/user-gkze`](../apps/user-gkze) declares both
  pieces and the CLI's zsh completion, and [coding-agents](../packages/coding-agents) stays
  person-neutral.
- **The CLI is a `github:` tool** with `prerelease = true` and
  `version_prefix = "fork-v"`, because every fork release is a prerelease
  tagged `fork-v<version>`. `latest` follows the newest one behind the
  24-hour release age, and `mise.lock` records each platform's asset and
  digest. Fork builds have OpenCode's update check compiled out, so nothing
  else changes the version. Not taken:
  - A hand-pinned `http:` tool: a version and a checksum per platform to
    bump for every nightly.
  - Building from a fork commit, as the card tools do: a Bun build of a
    large workspace on every upgrade, for binaries the fork's CI already
    publishes with digests.
- **The app is a hash-pinned `macos-app:` entry,** like Capy and T3 Code
  Nightly, and it updates itself from the fork's releases. Not taken: a mise
  plugin that follows the fork's releases, which is more to own for an app
  that already updates itself.
- **Trust:** the fork has no Apple developer identity and publishes no
  attestations, so its builds are ad-hoc signed and not notarized. The guard
  is each release asset's digest: in `mise.lock` for the CLI, in the entry
  for the app. The fork and its CI are the user's own.

### OpenCode (Rune): hash-pinned, no appcast feed (2026-11-28)

**Superseded** on 2026-12-18 by
[Fork desktop app, upstream CLI for OpenCode](#fork-desktop-app-upstream-cli-for-opencode-2026-12-18).

- **Goal:** run upstream [`anomalyco/opencode-rune`](https://github.com/anomalyco/opencode-rune),
  OpenCode's own desktop app, beside the fork's OpenCode Dev
  ([user-gkze](../apps/user-gkze)), in `~/Applications`.
- **In [`packages/coding-agents`](../packages/coding-agents),** not the user app: upstream's app is
  nobody's fork. A separate bundle (`anomaly.opencode-rune`) and state, so
  both apps coexist.
- **A hash-pinned `macos-app:` entry,** like Capy and Monocode Native. It is
  not a Sparkle app: the bundle carries no `SUFeedURL` and the project
  publishes no appcast, so the `sparkle:` backend has nothing to read.
- **mise cannot own the version.** The app updates itself from its own JSON
  release registry (`anoma.ly/release/opencode/desktop-rune/dev/<target>/info`:
  version, URL, size, SHA-256), checking 10 s after launch and every 10
  minutes. Only debug builds honour `OPENCODE_RUNE_UPDATE_FEED`, so a signed
  build's feed can't be repointed, and there is no persisted setting to turn
  auto-install off. The pin records what mise installed; the app moves it on.
  Not taken:
  - A backend plugin over the JSON registry (it carries version, URL, SHA-256
    and sequence, more than an appcast does): it would still be advisory for
    an app that replaces itself, and more to own.
  - The `github:` backend: it extracts the bundle without the `.app` wrapper,
    so the app never reaches `~/Applications` and LaunchServices never
    registers its `opencode-rune://` scheme.
- **Trust:** notarized, Developer ID Team ID 5NZ4Q7NXJ4 (Anomaly Innovations,
  Inc.), bundle ID anomaly.opencode-rune; the asset digest is the pin. `dev`
  is the only channel, so every build is a `v0.0.0-dev-<n>` prerelease and the
  pin is bumped by hand.

## Smaller choices

Smaller tool, configuration, and platform decisions, grouped by area.

### Shell, prompt and themes

- Vim mode in zsh from its own widgets (2026-11-24): `bindkey -v`, the
  `select-bracketed`, `select-quoted` and `surround` widgets zsh ships for
  text objects and surround, `edit-command-line`, and a hook for the cursor
  shape. Starship's `character` module already marks normal mode. Insert
  mode keeps the Emacs editing keys.
  - Not taken:
    - jeffreytse/zsh-vi-mode: adds visual-mode surround and number
      increment, but sets up its bindings in a precmd hook (inert under
      zsh-defer's `-mp`, then overwriting fzf's and Atuin's keys) and wraps
      widgets the autosuggestions and highlighter order depends on.
    - softmoth/zsh-vim-mode: the same built-ins, wired by a plugin.
    - Oh My Zsh's `vi-mode`: written for Oh My Zsh.
- [Sheldon](https://sheldon.cli.rs) for zsh plugins, with [Atuin](https://atuin.sh) replacing history-substring-search.
  Autosuggestions come from zsh's in-memory history, not Atuin's strategy,
  which forks `atuin search` for every key typed (2026-11-23).
- Zsh completions are declared per package, in a `completions.toml` beside
  its `mise.toml`, and one generator writes them all into a single cached
  `fpath` directory (2026-11-22). An audit found every completion that comes
  from a mise tool missing: ten tools shipped `_tool` files in install
  directories nothing put on `fpath`, and about twenty could print one but
  nothing ran them. Copying into one directory survives version changes
  (install paths move) and keeps `fpath` short.
  - A script meant to be sourced is declared `sourced = true`, so the
    generator writes the `#compdef` header it omits and calls the function
    it defines, as compinit's first invocation of an autoloaded file runs
    only its definitions (2026-11-29). Opt-in rather than inferred from the
    text, because one that runs `compinit` itself (`pkl`) would break when
    autoloaded. Likewise, a shipped `bashcompinit` script (such as `gcloud`'s
    `completion.zsh.inc`) is declared `bashcompinit = true`: the generator
    prepends `#compdef` and dispatches the registered `_comps[<cmd>]` once on
    first Tab so `bashcompinit` stays lazy-loaded with zero startup cost
    (2026-12-03).
  - Not taken:
    - Adding each tool's install directory to `fpath` at startup: one
      `mise where` fork per tool per shell, and paths change on upgrade.
    - `eval "$(tool completion zsh)"` in `.zshrc`: a fork per tool per shell,
      and most generated scripts expect to be autoloaded, not sourced.
    - mise's `[hooks] postinstall`: experimental, which the device doesn't
      enable; the `post-tools` bootstrap hook plus `.zshrc`'s staleness check
      cover installs and upgrades.
    - A per-tool `postinstall` on each `[tools]` entry: scatters one command
      over every entry, and doesn't remove completions for dropped tools.
- Every command a mise tool puts on `PATH` gets a man page, in one cached
  directory first on `MANPATH`, from a generator beside the completions one
  (2026-11-28). macOS's `man` looks for pages only beside `PATH` directories
  named `bin`, so of 35 tools shipping pages only six were found: every
  conda tool (git, grep, sed, tar, ssh, rsync, less, coreutils, …) showed
  the system's older page instead, archives that ship a loose page
  (ripgrep, bat, fd, sd, Infisical) showed none, and 94 commands had no page
  at all. Nothing is declared. Each command takes the first of: a page its
  tool ships; one another mise tool supplies (eza's man archive, a separate
  release asset conda-forge's package leaves out); the page of another name
  for the same file (`awk`, `bunx`); one help2man writes from its `--help`;
  the page of the command it's part of (`git-credential-osxkeychain`, which
  prints no help, gets `git-credential`'s). A tool keeps only pages named
  after commands, which drops those of the dependencies a conda environment
  carries (krb5's `kinit.1` beside OpenSSH would shadow the system's page
  for the system's `kinit`). On 2026-11-28 that gave all of zeus's commands
  a page: 768, 76 of them from help2man.
  - help2man runs each undocumented command's `--help` once per version
    (pages are cached by the file the command resolves to), with no input,
    a timeout, and mise's version as `--version-string` so `--version` isn't
    run. Files with a word for an extension aren't commands, so git-lfs's
    `install.sh`, which would install itself, is never run.
  - Not taken:
    - Adding each tool's man directory to `MANPATH` in the environment
      file: install paths change on every upgrade, and a conda environment's
      directory brings its dependencies' pages.
    - A `man.toml` per package declaring each page, like `completions.toml`:
      the pages are found without one, and a declaration would go stale
      silently when a tool adds pages.
    - Pages a tool prints itself: of these tools only fzf offers one
      (`fzf --man`), and it prints the page rendered, not its source.
- mise's own page sits beside mise, in `~/.local/share/man/man1/mise.1`
  (2026-11-28). mise isn't one of its tools, and its installer and
  `mise self-update` put only the binary in `~/.local/bin`, so it had no
  page. The man-pages generator renders it as mise's repository does: usage
  (`aqua:jdx/usage`) turns the spec `mise usage` prints into roff, so the
  page matches the installed binary exactly. `share/man` beside a `bin`
  directory on `PATH` is where `man` looks unaided, and where the release
  tarball puts it. The binary is one of the generator's inputs, so a
  self-update reruns it.
  - Not taken:
    - The cached man directory with the tools' pages: it keeps one
      directory, but the page belongs with the program it describes, as an
      installed tarball would have it.
    - Downloading `man/man1/mise.1` from the release tag or tarball: a fetch
      to pin per version, for a page the binary can already describe.
- [Bat](https://github.com/sharkdp/bat) follows the [shared flavor](../packages/appearance)
  (2026-12-12). Its previous `BAT_THEME=auto:system` selected Latte while
  the shared link pointed to Frappé. [The session environment](../packages/cli-tools/files/environment.d/20-cli-tools.conf)
  sets `BAT_CONFIG_PATH` through that link so each invocation reads the
  [active theme](../packages/cli-tools/mise.toml). An inherited `BAT_THEME`
  takes precedence until the old environment is cleared.
- Man pages are shown through bat (2026-11-28): `MANPAGER` pipes `man`'s
  output through `col -bx`, which strips the overstriking mandoc marks bold
  and underline with, into bat's man syntax, in Catppuccin Latte or Frappé.
  Bat's default, asking the
  terminal, falls back to Monokai when the terminal doesn't answer. `col` is
  macOS's: conda-forge's util-linux has none for macOS.
  - Not taken:
    - Neovim (`MANPAGER='nvim +Man!'`): finer highlighting and links between
      pages, but an editor's startup for every page.
    - Colors in less (`--use-color -D…`): two colors for bold and
      underline, not highlighting.
- zsh startup is staged for a first prompt under 50 ms, the point below which
  zsh-bench finds startup imperceptible (2026-11; it was ~140 ms). Measured
  2026-11-22 in a login shell on a pty, from spawn: prompt at ~40 ms, of which
  ~11 ms is the process starting, ~11 ms macOS's `/etc/zprofile` and
  `/etc/zshrc` and ~9 ms Starship drawing; queue drained at ~125 ms.
  - Only the prompt is set up before it draws. zsh-defer (via Sheldon) then
    loads mise activation, compinit, the plugins, fzf, Atuin and zoxide in
    order once zle is idle, with one prompt redraw at the end.
  - Until the queue drains (~90 ms), commands still get the
    right tool versions through mise's shims, but mise's per-directory `[env]`
    isn't applied yet, and completion, highlighting and Atuin aren't ready.
    Typed keys are buffered.
  - Suggestions bind as soon as their plugin loads (2026-11-22), ~20 ms into
    the queue, not at its end. That means managing zsh-autosuggestions'
    widget binding by hand (see [gotchas.md](gotchas.md#shell)), which also drops
    its rebind of every widget on every prompt.
  - mise activation is cached (2026-11-22): the script `mise activate zsh`
    prints, one per `PATH`, and the environment its `mise hook-env --force`
    works out, one per directory and `PATH`; ~70 ms together, the largest
    task in the queue. A new shell sources both and runs one unforced
    `mise hook-env`, mise's own per-prompt check, which exits early when
    nothing it watches has changed (~20 ms in all) and otherwise corrects the
    environment, after which that cache is dropped and the next shell writes
    it again. The two are separate caches because `mise activate` touches
    mise's data directory, which every cached environment then reads as a
    change: one file holding both made each rebuild invalidate every other
    directory's cache. `PATH` is in the names so that terminals starting
    shells with different ones don't share a cache only one can use.
    Roads not taken: no mise setting shortens it (`locked`,
    `offline`, `paranoid` off and the experimental `env_cache` each change
    under 1 ms; the time is 18 config files and 66 tools), and
    `activate --no-hook-env` drops the per-prompt hooks. The cost is a text
    match on one line of mise's script; when it stops matching, activation
    is plain again.
  - The first prompt borrows that cache's `PATH` (2026-11-22). It draws
    before activation, so in a repository Starship ran `git` and `bun`
    through shims (~65 ms each; the prompt took ~130 ms there, against ~30).
    `.zshrc` ends by putting the cached `PATH` in place and the queue's first
    own task takes it back, so nothing else sees it. In this repository the
    prompt now comes ~71 ms from spawn, ~95 ms sooner. Road not taken:
    activating before the prompt, which costs every shell ~20 ms.
  - Skip global startup files on macOS (2026-12-23). With both
    [`path.zsh`](../packages/shell/files/path.zsh) and
    [`zshrc`](../packages/shell/files/zshrc) installed,
    [`zshenv`](../packages/xdg/files/zshenv) sets `NO_GLOBAL_RCS`.
    Reading the system paths directly avoids running `path_helper` and
    undoing its ordering. The interactive shell now owns terminal navigation,
    UTF-8 combining characters and Apple Terminal integration. Changes to
    global startup files need separate review after system upgrades.
  - Roads not taken (2026-11-22), with what each would save:
    - `GIT_CONFIG_NOSYSTEM` for Starship (~14 ms of every ~31 ms prompt in a
      repository): gitoxide runs `git config` to find git's system config
      file. Starship has no setting for it, so it would mean patching the
      prompt command in its init script, and system-level git settings would
      stop reaching the prompt.
    - `unsetopt GLOBAL_RCS` to skip `/etc/zprofile` and `/etc/zshrc`
      (~11 ms before the prompt): `path.zsh` would have to read
      `/etc/paths.d` itself and `.zshrc` repeat Apple's key bindings.
    - Setting `ATUIN_SESSION` without `atuin uuid` (~7 ms, deferred):
      reimplements Atuin's id.
    - zcompiling the plugins and init caches (~6 ms of parsing, deferred):
      another set of files to keep fresh.
  - Tool init scripts (`sheldon source`, `fzf --zsh`, `atuin init`, Starship's
    full init) are cached under `$XDG_CACHE_HOME/zsh/init`. A cache
    regenerates when its binary's resolved path changes, or when `mise.lock`
    or its config files are newer. `compinit` trusts its zcompiled dump for a
    day.
  - Not taken:
    - evalcache: never invalidates on upgrade.
    - Caching `mise activate` without keying on `PATH` (its output embeds the
      current `PATH`; later solved above by keying the cache per `PATH`).
    - Shims-only mise: drops `[env]` and hooks to save ~23 ms.
    - powerlevel10k's instant prompt: would mean replacing Starship.
- [Starship](https://starship.rs) uses [Catppuccin](https://catppuccin.com) Latte in light mode and Frappé in dark. Starship
  can't detect the appearance, so on macOS a LaunchAgent runs [dark-notify](https://github.com/cormacrelf/dark-notify)
  (cormacrelf), which reads the appearance through AppKit. At login and on
  every switch it runs a script that links the matching flavor (first
  `~/.config/starship/current.toml`, now the shared link below). It replaced a
  `precmd` hook reading `defaults read -g AppleInterfaceStyle` (2026-11-22),
  which always reports light when Appearance is Auto. Not taken for detection:
  sindresorhus/dark-mode (correct, but unreleased since 2021 and a fork per
  prompt), the dark-light crate (reads the same key), `osascript` (~114 ms per
  prompt), asking the terminal for its background over OSC 11 (a round trip
  per prompt, uneven terminal support) and a Swift helper of our own (code
  where a tool exists). The palettes come from Catppuccin's official Starship
  port, cloned at a pinned commit through `[bootstrap.repos]` and combined
  with the shared settings by mise dotfile templates. Not taken: a hand-copied
  palette (no recorded source),
  an `http:` tool (tools install after dotfiles render, so a fresh bootstrap
  would fail), and ANSI color names themed by the terminal (drops the official
  palette).
- One link switches every tool's Catppuccin flavor (2026-11-22):
  `~/.config/catppuccin/current` points at `latte/` or `frappe/`, each package
  deploys its flavor files into those two directories, and [`packages/appearance`](../packages/appearance)
  holds dark-notify, the agent and the script that renames the link.
  `$STARSHIP_CONFIG` names `current/starship.toml` and `$FZF_DEFAULT_OPTS_FILE`
  names `current/fzfrc`. It came with [fzf](https://github.com/junegunn/fzf)'s colors, the second tool to follow
  the appearance: fzf reads the options file on every run, so Ctrl-T, `zi` and
  fzf-tab's completion menu all follow a switch with no shell hook. The colors
  are Catppuccin's official fzf port's `.rc` files, linked from a pinned
  checkout. Not taken: the starship-flavor agent also linking
  `~/.config/fzf/current` ([`packages/starship`](../packages/starship) would name a path
  [`packages/shell`](../packages/shell) owns), a `precmd` hook deriving fzf's
  flavor from Starship's link (fzf's colors would depend on the Starship
  package), a second dark-notify agent in [`packages/shell`](../packages/shell) (the script written
  twice), and fzf-tab's `fzf-flags` style (themes the completion menu only).
- [Zed](https://zed.dev) and [Rex](../packages/rex) follow the same
  Latte/Frappé split. Zed uses Catppuccin's
  official extension. Rex has no Catppuccin built in and no config-file theme
  setting, so a `final` bootstrap hook uses Rex.app's own client actions
  through rex-sdk: select each theme by name, importing it once
  from Catppuccin's pinned Ghostty palettes if Rex doesn't have it. This needs
  Rex's Remote Control setting, which stays on. Not taken:
  writing Rex's `Workspace.customThemes` preference directly (an undocumented
  JSON blob with random IDs), and shelling out to the `rex` CLI.

### Editors and language servers

- [Neovim](../packages/neovim) loads [Apple's Pkl plugin](https://github.com/apple/pkl-neovim)
  for standalone files and projects alike. It owns server startup so that
  trusting [the project configuration](../.nvim.lua) cannot start a second
  client. The [parser rock](../packages/neovim/files/nvim/rocks.toml) already
  supplies highlighting, so [the filetype setup](../packages/neovim/files/nvim/after/ftplugin/pkl.lua)
  uses native folding without a second parser manager.
- [Blood](https://blood-lang.org) in both editors uses Anomaly's own pieces
  (2026-12-22): the [tree-sitter-blood](https://github.com/anomalyco/tree-sitter-blood)
  grammar and the compiler's `blood lsp`. The [shared pin](#share-the-blood-grammar-2026-12-24)
  now supplies both [Neovim](../packages/neovim/files/nvim/rocks.toml)
  and [Zed](../packages/zed-blood/extension.toml).
  The language has no written grammar, so the compiler and that grammar are the
  reference. Not taken:
  - [Anomaly's Zed extension](https://github.com/anomalyco/blood/tree/dev/editors/zed):
    highlighting only, with the language server planned.
  - [blood-zed](https://github.com/WillCraig/blood-zed): a day old, not in Zed's
    registry, and downloads a compiler when it finds none.
  - [blood-lsp](https://github.com/conikeec/blood-lsp): wraps `blood lsp` and
    adds completion, rename and references, but is as new. Reconsider it if
    [Anomaly adopts it](https://github.com/anomalyco/blood/issues/591).
- Format Blood source and manifests with
  [bloodfmt](https://github.com/devalade/bloodfmt) (2026-12-23). The compiler
  supplies checking, linting and the language server. Both editors send the
  current buffer to the same formatter that [hk](../.config/hk.pkl) runs on
  disk. Leave the generated [dependency lock](../package.lock) to Blood.
- The repository is one Blood workspace (2026-12-22): Zed starts a language
  server at the project's root, where `blood lsp` found no package and answered
  nothing. [`workspace.blood`](../workspace.blood) fixes that for every member,
  as [`Cargo.toml`](../Cargo.toml) does for Rust. The cost is that dependency
  grants and [`package.lock`](../package.lock) sit at the root, not in the package.
- [Quint](https://quint-lang.org) (2026-12-22): Zed uses the registry's extension,
  and Neovim compiles [LegacyCodeHQ's grammar](https://github.com/LegacyCodeHQ/tree-sitter-quint)
  from git. The extension's
  [own grammar](https://github.com/zdavison/tree-sitter-quint) only labels tokens
  and has no license file, so Neovim's text objects couldn't use it.
- Editors run hk's tools on save through each editor's own idiom (2026-11-26):
  Zed through language servers and `formatter` settings in
  [`.zed/settings.json`](../.zed/settings.json), [Neovim](https://neovim.io) through
  [nvim-lspconfig](https://github.com/neovim/nvim-lspconfig), [conform.nvim](https://github.com/stevearc/conform.nvim) and
  [nvim-lint](https://github.com/mfussenegger/nvim-lint) configured by a project
  [`.nvim.lua`](../.nvim.lua) (exrc). Zed shows diagnostics
  only from language servers, and no extension exists for selene, yamllint,
  SwiftLint or editorconfig-checker, so Zed gets them through [efm-langserver](https://github.com/mattn/efm-langserver),
  an existing generic server, started by a small extension
  ([`packages/zed-efm`](../packages/zed-efm)). Not taken: one shared bridge server for both editors
  (uniform, but Neovim's idiom is nvim-lint), writing a server here
  (efm-langserver exists), and leaving those linters to hk alone in Zed.
  The repo's JSON Schemas moved from `jsonschema fmt` to Oxfmt, like all JSON:
  neither editor can pick a formatter by file name, so keeping
  `jsonschema fmt` (schema-aware keyword order) would have made every save
  fail hk.
- Neovim plugins through [rocks.nvim](https://github.com/nvim-neorocks/rocks.nvim) (2026-11-22; the roadmap had said
  LazyVim). Plugins are LuaRocks packages, so their authors declare
  dependencies and build steps, and `rocks.toml` (committed, rewritten by
  `:Rocks`) is the whole declaration. LuaRocks and Lua 5.1 come from mise, not
  from rocks.nvim's bootstrap, which builds its own LuaRocks with `make`;
  `init.lua` installs rocks.nvim itself at the version `rocks.toml` pins.
  - Not taken:
    - `vim.pack` (built in since Neovim 0.12): commit-hash lockfile and no
      extra toolchain, but no dependency resolution or build steps.
    - lazy.nvim: the most popular manager, but dependencies and builds are
      declared by the user, plugin by plugin.
    - Distributions (LazyVim, AstroNvim, NvChad): too much configuration this
      repository wouldn't own or pin.
    - mason.nvim for language servers: it downloads its own binaries; servers
      come from mise.
- [Tree-sitter](https://tree-sitter.github.io/tree-sitter/) text objects through
  [nvim-treesitter-textobjects](https://github.com/nvim-treesitter/nvim-treesitter-textobjects) alone
  (2026-11-26), pinned to a commit, with [`packages/neovim`](../packages/neovim)'s own queries
  filling every gap its queries leave for the languages we install. Complete
  means every construct a language has; a test lists what each lacks and why,
  and fails on a missing, unmatched or stale capture or an unlisted parser.
  - Not taken:
    - mini.ai on top: its extras (parser-free objects, next/last) aren't
      Tree-sitter; it may come later with other mini.nvim modules.
    - Helix's queries as the source: they cover less, under other names.
    - Waiting for upstream: each added query is a candidate contribution.
- Neovim's sidebars (2026-11-28): [neo-tree.nvim](https://github.com/nvim-neo-tree/neo-tree.nvim) as the file explorer on the
  left, with its source tabs (files, open buffers, git status), and
  [aerial.nvim](https://github.com/stevearc/aerial.nvim) as the symbol outline on the right, from the language server
  or else Tree-sitter, so it works in files without a server. Both draw
  ASCII, arrows, shapes and box drawing: no Nerd Font is installed, so
  neo-tree's per-file-type icons (from nvim-web-devicons, a dependency of
  its rock) are off.
  - Reversed the same day: nvim-tree.lua first. Popular, no dependencies,
    and its filters narrow the tree to open buffers (`B`) or changed files
    (`C`), but it has no tabs to switch between those views; neo-tree's are
    wanted. neo-tree costs plenary and nui, and is current on luarocks.org
    (nvim-tree needed a git pin).
  - Not taken:
    - mini.files: a floating column view, with no sidebar to keep open.
    - oil.nvim: edits one directory as a buffer, full screen.
    - snacks.nvim's explorer: part of a large collection overlapping the
      mini.nvim modules planned.
    - outline.nvim: language servers only.
    - `gO` alone (Neovim's document symbols): a static list, still there.
- Nerd Font icons as a fallback font (2026-12-17): [Symbols Nerd Font
  Mono](https://github.com/ryanoasis/nerd-fonts) (MIT, icons only), installed by
  [`apps/user-gkze`](../apps/user-gkze) and named in Zed's
  `buffer_font_fallbacks` and `terminal.font_fallbacks`. Rex already falls back
  on its own. Berkeley Mono stays unmodified. Not taken: patching Berkeley
  Mono with `font-patcher` (the Personal EULA forbids derivative works, which
  it defines to include encrypting, and released FontForge misreads its CFF
  side bearings), and committing patched fonts encrypted.
- Neovim's structural editing (2026-12-06): [treewalker.nvim](https://github.com/aaronik/treewalker.nvim) moves between
  and swaps Tree-sitter nodes, and [treesj](https://github.com/Wansmer/treesj) splits and joins them, beside
  the text objects. Neither is on luarocks.org or tags releases, so both are
  pinned to commits through rocks-git.
  - Keys: treewalker maps none; its README's `<C-h/j/k/l>` moves are taken,
    giving up Neovim's `<C-l>` redraw (`:nohlsearch` remains). Its suggested
    `<C-S-h/j/k/l>` swaps reach Neovim only over an extended keyboard
    protocol, so swaps go on `<leader>h/j/k/l`. treesj's own keys hard-code
    `<space>` and claim `<space>s` and `<space>j`, so they're off; `gS` (the
    key splitjoin.vim and mini.splitjoin use, unmapped in Neovim) toggles.
  - Not taken:
    - syntax-tree-surfer: archived.
    - iswap.nvim, sibling-swap.nvim: swaps treewalker already does.
    - ts-node-action: per-node actions beyond split and join; may come later.
    - mini.splitjoin: splits by brackets, not by syntax node.
    - flash.nvim's Tree-sitter mode: selection by label, a jump plugin first.
    - ssr.nvim: structural search and replace; a candidate later.
    - nvim-paredit: Lisp only.
- Language servers are project tools in `mise.toml`, wired up in a committed
  `.zed/settings.json` by bare command name (Zed resolves it on the project
  shell's `PATH`). Not taken: letting Zed and its extensions download their
  own servers (unpinned, unverified, outside mise).
- TypeScript's language server is tsrs (`tsrs --lsp --stdio`), Oxc's Rust
  port of TypeScript 7, through the tsgo extension's `typescript-ls` id; it
  speaks the same protocol as `tsgo --lsp`. It replaced TypeScript 7's own
  `tsc --lsp` (2026-11-22). Bun has no language server, and vtsls wraps the
  old JavaScript `tsserver`.
- Pkl's language server costs a Java runtime (Temurin, via mise), since Apple
  ships pkl-lsp only as a jar.

### Apps and packaging

- Pi installs releases at publish time, past the 24-hour age gate
  (2026-11-28): `npm:@earendil-works/pi-coding-agent` joins
  `minimum_release_age_excludes` in the device's `config.toml`, so 1.7.0
  installed hours after npm published it instead of after the gate cleared
  that evening. Pi ships fixes often enough that the wait kept the agent a
  version behind. The guards that remain are npm's `latest` tag and the
  lockfile entry's provenance, verified before install.
  - Not taken:
    - Dropping the age gate device-wide: every other tool keeps its day.
    - A per-tool override beside the tool in `packages/coding-agents`: mise's
      `minimum_release_age_excludes` is its only per-tool form, and the
      setting itself is device-global, like every other one.
- One updater per tool: mise (2026-11-24). Tools mise installs don't update
  themselves, and [Topgrade](https://github.com/topgrade-rs/topgrade) skips the
  steps that would upgrade them from outside mise (the `[misc] disable` list
  in [`packages/cli-tools`](../packages/cli-tools)).
  Self-updaters are turned off where a tool has a switch (Topgrade, Claude
  Code, Cursor Agent, Grok, Antigravity) or pointed at mise (Pi). An upgrade
  outside mise skips the lock
  and the 24-hour minimum release age, and it can install a second copy that
  shadows mise's on `PATH` ([gotchas.md](gotchas.md#mise)).
  - Not taken:
    - Allowing Claude Code's script in npm (`allow-scripts`): it makes the
      unlocked second copy work instead of removing it.
    - Moving mise's shims ahead of node's `bin`: it hides the second copy
      without stopping what creates it.
- Zed Nightly through a small mise package-manager plugin rather than a pin:
  Zed updates itself, so the plugin installs once (verified) and reports
  whatever Zed has installed. Nightly replaced the stable cask (2026-11-22).
  Declaring a `zed:` package counts as the owner accepting Zed's General Terms
  of Service, so the plugin accepts the agreement in the disk image (as
  Homebrew does for casks).
- [Zoom](https://www.zoom.com/) through a small mise package-manager plugin too,
  [`packages/mise-zoom`](../packages/mise-zoom), from the app bundle inside
  Zoom's installer package (2026-11-25). Zoom
  ships only `.pkg` installers and has no Mac App Store build. The app bundle
  in the package's payload is complete, signed and notarized on its own, so
  the plugin has Gatekeeper confirm the package is Zoom's, unpacks it with
  `pkgutil --expand-full`, verifies the app and copies it into
  `~/Applications`: user-level, no sudo, and none of Zoom's install scripts
  run. It installs from Zoom's "latest" endpoint (no older builds, no
  checksums: the signatures are the trust). It then registers Zoom's
  background updater the way Zoom's installer does
  (`ZoomUpdater --async_install`: per-user LaunchAgents, no root), so Zoom
  keeps itself patched and the plugin's upgrade is a no-op. A package counts
  as installed when both the app and the updater are there, so either is
  restored without the other. The package is named for the tool it extends,
  like [`packages/mise-sparkle`](../packages/mise-sparkle), and Zoom itself is declared with
  [`packages/macos-desktop`](../packages/macos-desktop)'s everyday apps. Its plugin is linked by hand on a
  fresh machine, like Zed's. Not taken:
  - `brew-cask:zoom`: mise runs a cask's `.pkg` through `installer` with sudo
    against `/` (`appdir` doesn't apply), which puts Zoom in `/Applications`
    as root, and Zoom's scripts then add a root update helper
    (`us.zoom.ZoomDaemon`). Zoom doesn't need any of that, so it would be
    system-level without the app requiring it.
  - `brew-cask:zoom-for-it-admins`: the MDM variant, system-wide and marked
    as managed by an organization.
  - Running Zoom's installer for the current user only
    (`installer -target CurrentUserHomeDirectory`, which the package allows
    and which needs no root): its scripts also launch Zoom, and the bundle
    plus the one updater command does the job.
  - `macos-app:`: it doesn't unpack installer packages.
  - Leaving Zoom's updater unregistered: the bare app updates only when
    someone accepts its prompt, and a meeting client goes stale that way.
  - mise as the updater (an upgrade hook that replaces an older app behind a
    release-age guard, as packages/mise-sparkle does): more to own for an app
    that already updates itself.
- [Zeron](https://zeron.sh) through a small mise package-manager plugin too,
  [`packages/mise-zeron`](../packages/mise-zeron) (2026-12-09), because Zeron
  updates itself from its own release manifest and its app is a plain signed
  archive. The manifest publishes a SHA-256 for every asset, so the plugin
  checks the archive, then verifies the app's signature, Team ID
  (`5XY3M483YQ`), notarization and bundle ID (`sh.zeron.app`), and copies it
  into `~/Applications` through a staging path. It keeps tracking `latest`, the
  app keeps itself current, and the plugin's upgrade is a no-op. The plugin
  defaults to a user-level install. Zeron's CLI ships inside
  the app. Its shim in `$ZERON_DATA_DIR/cli-shim` comes late on `PATH`.
  [`packages/zeron`](../packages/zeron) installs the app before dotfiles
  link that binary at `~/.local/bin/zeron`, so the shell reaches the
  bundled binary first. Not taken:
  - `macos-app:zeron`: it rejects `version = "latest"` and needs a hand-kept
    `version` and `sha256` per release, which turns every Zeron release into a
    config edit.
  - `sparkle:zeron`: Zeron ships no Sparkle appcast, and the backend parses
    appcast XML with EdDSA signatures.
  - A `brew-cask` entry: no cask exists for Zeron.
- Xcode from the Mac App Store, in its own package, [`packages/xcode`](../packages/xcode)
  (2026-11-29), for iOS and macOS app builds on the machine and by build
  agents over SSH. It is a feature only macOS has, so it isn't in
  [`packages/macos-desktop`](../packages/macos-desktop), which a device needing no Xcode still links. A
  `post-packages` hook (Bun, like the hostname hook) finishes what the App
  Store leaves undone and mise has no keys for: it selects Xcode with
  `xcode-select`, accepts the license, runs the first-launch setup and
  downloads the iOS platform, checking each first and asking for sudo only
  when one is needed. Linking the package counts as accepting Xcode's
  license, as declaring a `zed:` package accepts Zed's terms. Not taken:
  - Apple's developer-site `.xip` downloads (or `xcodes`, which fetches
    them): they need an Apple developer sign-in on every install, and the
    App Store build updates itself.
  - `DEVELOPER_DIR` in `environment.d` instead of `xcode-select`: no sudo,
    but it only reaches processes that read the session environment, and it
    breaks every `xcrun` while Xcode isn't installed yet.
  - Leaving the license and first launch to opening Xcode once: a build
    agent never opens it, and `xcodebuild` refuses to run until the license
    is accepted.
- [Tailscale](https://tailscale.com) is the Standalone app (`brew-cask:tailscale-app`, a signed and
  notarized `.pkg` that mise runs through `installer` with sudo), installed
  system-level because its network system extension must run from
  `/Applications`. Not taken: the open-source `tailscale`/`tailscaled` CLI
  (`aqua:tailscale/tailscale`), which needs a hand-installed root daemon and
  has no menu bar app, and the Mac App Store build (sandboxed, behind Apple's
  review cadence).
- [`packages/rex`](../packages/rex) talks to Rex's control API through
  [rex-sdk](https://github.com/gkze/rex-sdk) (2026-11-23), an
  Effect-native SDK by Dillon Mulroy, used through the fork `gkze/rex-sdk` and
  pinned to a commit as a Bun `github:` dependency. The fork adds a `bun`
  export condition (the TypeScript source, since a git dependency is never
  built; the root tsconfig sets `customConditions: ["bun"]` to match), Effect
  4 (one copy across the workspace) and Rex API revision 19; its commits
  keep upstream's style so they can merge back. It replaced a hand-written
  client with schemas generated by `rex-codegen`, which had to work around
  Bun percent-encoding spaces in `ws+unix:` URLs (Rex.app's socket is under
  `Application Support`); rex-sdk dials the socket itself through `ws`'s
  `createConnection`, finds macOS's default socket and decodes `$REX_SERVER`.
  Not taken: keeping the in-repo client (a second implementation of the same
  wire contract), depending on upstream directly (unpublished, revision 18
  only, and its `exports` name only an unbuilt `dist/`).
- On 2026-12-14 [Rex](../packages/rex) moved to the snapshot feed through
  [mise-sparkle](../packages/mise-sparkle). Install it before dotfiles so the
  CLI link resolves on a new machine. The CLI discovers the running server
  without starting one. The [Bun patch](../packages/rex/rex-sdk.patch) carries
  the generated revision 41 codecs and handshake until the fork publishes
  them. The [client action schema](../packages/rex/types/font.schema.json)
  is separate from server methods. Pinning it keeps Lua checks offline.
- Codex, Pi and Claude Code install as `npm:` tools through mise's embedded
  [aube](https://aube.sh), which verifies npm provenance. Not taken:
  `npm.package_manager = "bun"` (global to every `npm:` tool, skips provenance,
  and `paranoid` makes that an error) and `bun add -g` (outside mise, unlocked).
  Bun only runs Claude Code's postinstall, which aube skips, to put the native
  binary in place.
- Nanocode is built from Git at a pinned commit (2026-11-29):
  `cargo:nanocodexyz/nanocode` with `crate = "nanocode-cli"`, in
  [`packages/coding-agents`](../packages/coding-agents), replacing a hand-run
  `cargo install` and two
  hand-made links. It isn't on crates.io and its version tags trail master.
  - Not taken: its prebuilt binaries. They are one rolling GitHub release
    whose installer assembles several parts (the binary, a Python runtime, a
    driver) into `~/.nanocode/bin` and edits `~/.zshrc`; mise's `http:`
    backend can't pin or order builds named by hash.

### Tooling, testing and lockfiles

- Packages that extend another tool are named after it (2026-11-24):
  `packages/sparkle` became [`packages/mise-sparkle`](../packages/mise-sparkle),
  since it is a mise backend plugin, not a feature of the machine (the plugin
  itself is still `sparkle`, so tools stay `sparkle:<app>`). `mise-<name>` is
  also the usual name for a published mise plugin.
  [`packages/zed`](../packages/zed) first kept the Zed plugin as how the editor
  feature installs; it moved to [`packages/mise-zed`](../packages/mise-zed)
  (2026-11-26), matching [`packages/mise-zoom`](../packages/mise-zoom). The
  plugin installs any Zed channel and changes with Zed's feed and mise's API;
  [`packages/zed`](../packages/zed) is one
  choice (Nightly, its CLI link, the early-install hook) and changes with how
  the machine uses Zed. Zed's settings stay in the user app: they are
  preferences.
- The common command-line userland (coreutils, findutils, diffutils, awk,
  sed, grep, tar and compressors, make, patch, less, rsync, curl, git, bash)
  comes from conda-forge through mise, joining OpenSSH (2026-11). macOS ships
  BSD variants and frozen GPL-2 era copies (bash 3.2, make 3.81), and the
  same packages exist on Linux. They take the usual names ahead of the system
  directories.
  - Not taken:
    - uutils coreutils (Rust, in the mise registry): not yet a full drop-in.
    - `g`-prefixed names (`gsed`, `gtar`): every tool and script would have
      to opt in.
    - zsh from conda-forge: changing the login shell needs root and
      `/etc/shells`; the OS zsh stays.
- mise's upstream plugin type definitions are fetched as a pinned tool rather
  than hand-written stubs.
- Lua tests use LuaUnit under LuaJIT (both from mise: `http:` with a checksum,
  and conda-forge). Not taken: busted, the more common runner, because it
  installs through LuaRocks with C rocks, which mise can't lock.
- Git holds sources, pins and lock material, including the generated lock
  directories (`.mise/locks/`, a device's `locks/`): `mise.lock` refers to each
  by path and digest, so the lock is incomplete without them. Left out: tool
  caches, machine-local overrides (`*.local`, `*.local.*`) and OpenPGP files.
  `.gitignore` lists only what this repository's own tools and conventions
  produce.
- The repository's `mise.lock` covers `macos-arm64` and `linux-x64` only
  (`lockfile_platforms`, 2026-11-22). pkl and cargo-deny publish no Intel
  macOS build, and selene and Temurin no arm64 Linux one, so a lock over
  every platform could never pass `mise lock --check`. Add a platform when a
  device needs it.

### XDG and system

- Fresh-machine bootstrap (2026-11-24): what bootstrap can't do for itself
  is a short [first run](../README.md#first-run) in the README (Command Line
  Tools, mise, clone, link the config and the Zed plugin, `gh auth login`);
  bootstrap does the rest in one pass. [`packages/zed`](../packages/zed)
  installs Zed from a pre-dotfiles hook, because mise's
  plugin packages phase comes after the dotfiles and Dock that need the app.
  Hooks that run Bun scripts name Bun to `mise exec` in the repository, which
  installs Bun and the workspace and nothing else. Licensed fonts are a
  documented first-run download, checked against their recorded SHA-256s.
  Not taken: two bootstrap passes (skip what fails, rerun); copying the fonts
  only when present (a script for what one download step covers); a
  `git::…//packages/mise-zed` plugin URL (installs from the remote, not the
  checkout).
- A dotfile layout mirroring `$HOME` (one `"~"` entry per package) was tried
  and reverted: it put hidden files in the repo, and identical keys collide
  across packages.
- The Mac's names (computer name, Bonjour `LocalHostName`, Unix `HostName`,
  SMB NetBIOS name) are all set to the device's `vars.hostname` by
  [`packages/macos-desktop`](../packages/macos-desktop)'s `pre-packages` hook, running its
  [`scripts/hostname.ts`](../packages/macos-desktop/src/Hostname.ts). The device's `config.toml` holds only the name: a
  hook there would have to reach the package through `$HOME` and the conf.d
  link, since its `config_root` is `$HOME`. It reads each name and runs
  `sudo scutil --set` (or `defaults write` for NetBIOS) only for those that
  differ, so a settled machine never prompts.
  mise has no hostname key, and settings plugins may not use sudo. Not taken:
  a settings plugin (no root), and setting the names by hand in System
  Settings (not reproducible).
- Low Power Mode stays off on battery (2026-12-07): the `post-tools` hook of
  [`packages/macos-desktop`](../packages/macos-desktop) runs
  [`scripts/power.ts`](../packages/macos-desktop/src/Power.ts), which
  pins `pmset -b powermode 0` and `powernap 0` on battery, reading
  `pmset -g custom` first so it runs `sudo` only for values that differ.
  Reversed the earlier choice to turn Low Power Mode on automatically when
  unplugged; AC power settings are left untouched.
- Control-scroll screen zoom is raw defaults in [`packages/macos-desktop`](../packages/macos-desktop)
  (2026-11-26): the four preferences System Settings writes, two of them in
  `com.apple.universalaccess`, with its notification posted from the
  post-defaults hook. macOS lets only an app with Full Disk Access write that
  domain, which makes the access a first-run step for the terminal. It is an
  on-or-off default like tap to click, so it sits in the package, not the user
  app. Not taken: turning it on by hand in System Settings (not reproducible),
  a configuration profile (installing one needs approval in System Settings,
  or MDM), and setting only the HID `HIDScrollZoomModifierMask` property (the
  state a bare preference write leaves, in which nothing zooms).
- Each package declares the entries its tools leave in `$HOME` in a
  `home_allow_<name>` var beside the tool, and [`packages/xdg`](../packages/xdg)'s bootstrap
  task allows every such var (2026-11-22). mise merges `[vars]` across
  `conf.d`, a device's `config.toml` included. Its per-tool environment
  redirects moved the same way, into each package's own `environment.d`
  file. Before, [`packages/xdg`](../packages/xdg) held one list naming other packages' tools and
  the device's MDM. Not taken: a directory of allowlist files linked through
  `[dotfiles]` (a file and a link per package for one line of data).
- `~/.local/bin` is guarded like `$HOME` (2026-11-29): it comes second on
  `PATH`, so a file left there shadows a mise tool, and an agent working
  outside this repository had linked a `cargo install` build into it by hand.
  [`packages/xdg`](../packages/xdg)'s bootstrap task now warns about every entry there that
  nothing declares. Declared means a `[dotfiles]` entry deploys it (Rex's and
  Zed's CLIs) or a package lists it in a `bin_allow_<name>` var with the
  reason (mise itself, Aside's CLI). The check moved from a shell loop in the
  task to [`packages/xdg/src/Guard.ts`](../packages/xdg/src/Guard.ts), one function over a table of the
  two directories, reading `mise vars --json` and
  `mise dotfiles status --json`.
  - Not taken:
    - Dropping `~/.local/bin` from `PATH`: mise's installer puts mise there,
      and the Rex and Zed links need a directory on `PATH`.
    - A Lua mise plugin hook: the check is no backend or hook of a tool, and
      automation here is Bun TypeScript.
    - Deleting strays: the guard only warns, as for `$HOME`.
- XDG redirection stops at what a tool natively supports (2026-11-23): an
  environment variable or a setting it documents for where its files go. A
  tool with no such option keeps its `$HOME` entry, allowed in its package's
  `home_allow_<name>` with the reason. Not taken: wrapper scripts that set
  `HOME`, symlinks from `$HOME` into XDG directories, and patching tools. They
  fight upstream, break on updates and cost more than a tidy `$HOME` is worth.
- Dedicated non-indexed Case-Sensitive APFS build volume on macOS (2026-12-06):
  [`packages/build-volume`](../packages/build-volume) declaratively provisions
  `/Volumes/Build` (`APFSX`, Spotlight disabled via `mdutil -i off`/`-E` +
  `.metadata_never_index`, `.fseventsd/no_log`, Time Machine excluded, hidden in
  Finder) and redirects high-churn reproducible state onto it
  (`XDG_CACHE_HOME`, `CARGO_TARGET_DIR`, `RUSTUP_HOME`,
  `CARGO_HOME`). Subdirectory `.metadata_never_index` markers are ignored by
  `mds` on macOS 27.2.1, causing `mds` (35+ GB RSS) and `fseventsd` (~95% CPU)
  spikes in large build directories. Rejected manual System Settings
  Spotlight Privacy exclusions (not declarative and does not silence
  `fseventsd`), or a case-insensitive volume (Case-Sensitive APFS preserves
  Linux filename parity).
- [Build volume reconciliation](../packages/build-volume/README.md#reconciliation)
  binds each change to the APFS volume UUID. A device name can be reused
  between probes. The [Swift](https://www.swift.org/)
  [helper](../packages/build-volume/src/Markers/Markers.swift) checks the
  opened mount after authentication and creates markers relative to directory
  descriptors. This keeps a later pathname lookup from redirecting a marker
  write and preserves existing directory permissions. Restricted inspection
  uses cached privileges only, so an unreadable marker cannot trigger a
  password prompt during a check. [Provisioning](../packages/build-volume/src/Helper.ts)
  verifies a pinned build before transferring its bytes to a protected
  location. Reconciliation verifies that installation before use. The
  [creation record](../packages/build-volume/src/Creation.ts) preserves
  identity across retries without relying on localized command output.
- Library-first TypeScript packages with composable Effect CLIs under
  [`apps/cli-universe`](../apps/cli-universe) (2026-12-06): new TypeScript
  packages expose their library API via subpath exports (`"./*": "./src/*.ts"`),
  export a composable `effect/cli` command (`src/Cli.ts`) + `bin` shim
  (`src/Bin.ts`), and mount into `apps/cli-universe` (`universe <pkg> ...`)
  instead of adding ad-hoc `scripts/` directories. Every `effect/cli` flag must
  declare both a short and a long option, enforced by
  `universe/cli-flag-short-and-long` in
  [`packages/oxlint-plugin-universe`](../packages/oxlint-plugin-universe).
- Resolve a sibling package from the config tree before walking to it
  (2026-12-07): [`packages/openpgp-card`](../packages/openpgp-card)'s `sq` build
  patches in [`packages/sequoia-keystore`](../packages/sequoia-keystore) by
  resolving `{{ config_root }}` (`~/.config/mise/conf.d/openpgp-card`, a
  symlink) with `realpath` and taking its parent, and it stops with the
  resolved path when the keystore manifest is absent. `conf.d` composes the
  packages that have a `mise.toml`; a library one package consumes
  ([`sequoia-keystore`](../packages/sequoia-keystore)) is
  not composed, so the sibling comes from the repository path. Not taken:
  linking `conf.d/sequoia-keystore` so the original `../sequoia-keystore` path
  resolves (a non-composed library would enter the device's feature list and
  the package's build would depend on device composition), keeping the
  unresolved relative path (it fails only after a bootstrap reaches the last
  hook), and spelling out the checkout path.
- Comment linting split by layer: per-file-type structural rules plus
  [Harper](https://writewithharper.com) for cross-language comment prose
  (2026-12-12): per-language linters ([Oxlint](https://oxc.rs/docs/guide/usage/linter),
  Clippy, [swift-format](https://github.com/swiftlang/swift-format),
  [yamllint](https://yamllint.readthedocs.io)) keep ownership of syntax,
  directives, and doc-comment semantics, while `harper-cli` in
  [`.config/hk.pkl`](../.config/hk.pkl) and `harper-ls` in
  [`.zed/settings.json`](../.zed/settings.json) and
  [`.nvim.lua`](../.nvim.lua) check grammar and readability inside comments
  across the file types Harper natively parses via Tree-sitter (`ts`, `tsx`,
  `js`, `rs`, `swift`, `lua`, `toml`, `sh`). Rules that duplicate
  [typos](https://github.com/crate-ci/typos) (`SpellCheck`, `SplitWords`) or
  conflict with technical vocabulary, CLI flags, or dotfiles are ignored with
  reasons beside the step. Aim for 80 columns when wrapping comments. Zed
  and Neovim mark that boundary alongside the 100-column guide.
  [yamllint](../.config/yamllint.yaml) checks YAML lines at 80 with its
  native exceptions for unbreakable values. Other formats keep their own
  width rules. A separate scanner would duplicate each parser and its
  handling of strings and directives. A repo-wide ban on comments remains
  parked in [philosophy.md](philosophy.md#parked) because exception reasons,
  `SAFETY:` invariants, and verification pins are required.
- [pnpm](https://pnpm.io) belongs in [runtimes](../packages/runtimes)
  (2026-12-13). Its [environment file](../packages/runtimes/files/environment.d/20-runtimes.conf)
  sets `PNPM_HOME` under XDG and the [shell PATH list](../packages/shell/files/path.zsh)
  includes its `bin` directory so [Topgrade](https://github.com/topgrade-rs/topgrade)
  can run global updates even with no global packages installed
  ([gotchas](gotchas.md#mise)). Using `~/.local/bin` would cause the
  [XDG guard](../packages/xdg) to flag every global install as undeclared.
- OpenCode's background server starts at login on all three workstations
  (2027-01-01). The shared [user profile](../apps/user-gkze/mise.toml)
  declares the `opencode-server` LaunchAgent (`RunAtLoad`,
  `KeepAlive = { SuccessfulExit = false }`, since a second `serve --service`
  exits 0 when one is already running) and merges `port = 4096` into each
  machine's `~/.config/opencode/service.json`. The upstream default
  `0xC0DE` (49374) sits in macOS's ephemeral range (49152–65535), so another
  app such as Ardia can take it before the server binds; the merge preserves
  each machine's password and remote route. Pinning the port on Argus and
  Rocinante replaces the manually installed `dev.george.opencode-server` job.
