# Decisions

Design choices and the roads not taken, newest context last. The current shape
is the minimal end of a longer exploration, recorded here because the
long-term direction may come back. Add an entry when a choice is made or
reversed.

- [Machine configuration: mise, not Nix](#machine-configuration-mise-not-nix-2026-11)
- [One repository for everything, open to everyone](#one-repository-for-everything-open-to-everyone-2026-11)
- [TypeScript: Effect first, Bun as the toolchain](#typescript-effect-first-bun-as-the-toolchain-2026-11)
- [Identity: an OpenPGP tree on a YubiKey](#identity-an-openpgp-tree-on-a-yubikey-2026-11)
- [Secrets: paper roots, Infisical for operational secrets](#secrets-paper-roots-infisical-for-operational-secrets-2026-11)
- [Baseten's key](#basetens-key-keychain-and-mise-env-2026-11-28) & [Cloud drive tokens](#cloud-drive-tokens-rclones-config-encrypted-keychain-password-2026-11-28)
- [Packages by feature, not by platform](#packages-by-feature-not-by-platform-2026-11-22)
- [Secure Enclave signing](#secure-enclave-signing-a-sequoia-key-store-backend-2026-11-24)
- [Sparkle apps](#sparkle-apps-a-mise-backend-plugin-mise-as-the-updater-2026-11-24) & [Un-notarized sparkle apps](#un-notarized-sparkle-apps-pinned-by-certificate-2026-12-02)
- [OpenCode from a personal fork](#opencode-from-a-personal-fork-in-the-user-app-2026-11-26) & [OpenCode (Rune)](#opencode-rune-hash-pinned-no-appcast-feed-2026-11-28)
- [Sq's OpenSSL pin](#sqs-openssl-pin-one-value-a-launch-check-2026-11-28)
- [Smaller choices](#smaller-choices)

## Machine configuration: mise, not Nix (2026-11)

1. **[Nix](https://nixos.org) was considered first:**
   [nix-darwin](https://github.com/LnL7/nix-darwin) plus
   [home-manager](https://github.com/nix-community/home-manager), with and
   without flakes, including [Determinate Nix](https://determinate.systems). Its
   module system fits an "identities, profiles, devices" model well. Rejected
   for the Nix language itself: the goal is something statically and strongly
   typed, ideally interpreted to avoid a compile-before-run bootstrap problem.

2. **Typed build systems were researched:** [Bazel](https://bazel.build),
   [Buck2](https://buck2.build) and [Pants](https://www.pantsbuild.org) for
   granular build graphs; [Tangram](https://www.tangram.dev) and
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

## One repository for everything, open to everyone (2026-11)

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

## TypeScript: Effect first, Bun as the toolchain (2026-11)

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
  ([tsrs](https://github.com/oxc-project/tsrs), Oxc's Rust port of TypeScript 7, in place of the Go-based
  `oxlint-tsgolint`), and ESLint plugins. tsrs also type-checks whole projects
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
  in-process through a [napi-rs](https://napi.rs) Node-API module over Oxc's own crates, rather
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
- [`packages/effect-bun`](../packages/effect-bun) (2026-11-22) holds what those
  scripts would otherwise each repeat: `Script.main` (run a command as the
  program, with Bun's services, only when its module is the entry point),
  `Subprocess` (argv in, a non-zero exit is a typed failure), `Atomic.replace`
  (create beside, rename over) and `Testing` (an Effect as a `bun test` test,
  with a scoped temporary directory). Each module is its own export
  (`@universe/effect-bun/Script`), so there is no barrel. Not taken:
  `@effect/vitest`, which would bring Vitest in beside `bun test`.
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

## Identity: an OpenPGP tree on a YubiKey (2026-11)

- An offline primary key with signing, encryption and authentication subkeys on
  the card, instead of one SSH key per application. It gives one tree for git
  signing, SSH and encryption, with revocation and expiry from a single root.
- Sequoia (`sq`, `oct`) instead of GnuPG, whose `scdaemon` would also take
  exclusive control of the card.
- The card's KDF PIN hardening stayed on. The stock SSH agent and `oct-git`
  couldn't handle it, so both run from patched forks until the fix is
  released upstream.
- Touch policy is Cached for every key, decryption included, accepting a
  15-second window for convenience.
- SSH host trust: trust on first use by default, with GitHub's keys pinned from
  its HTTPS API.

## Secrets: paper roots, Infisical for operational secrets (2026-11)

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

## Baseten's key: keychain and mise env (2026-11-28)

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
  Linux device would need its own source. Everything else still goes through
  `infisical run`; adding a second key this way means revisiting this entry.
- Not taken: `infisical run -- baseten …`, which keeps the per-command rule but
  has to wrap every invocation; fnox's 1Password provider, which hands a key
  only to tasks that list it but is still experimental in mise, and this key
  is needed by an interactive CLI, not a task.

## Cloud drive tokens: rclone's config encrypted, keychain password (2026-11-28)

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

## Packages by feature, not by platform (2026-11-22)

- **The principle:** the Common Closure Principle (Robert C. Martin's package
  principles; cohesion in Constantine and Yourdon's *Structured Design*):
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

## Secure Enclave signing: a sequoia key store backend (2026-11-24)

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

- **No Swift in this repository** *(reversed: Swift returned with
  [`packages/sequoia-secure-enclave`](../packages/sequoia-secure-enclave),
  [`packages/macos-tcc`](../packages/macos-tcc), and
  [`packages/meerkat`](../packages/meerkat), along with `swift-format`,
  `swiftlint`, and `swift-test` in [`.config/hk.pkl`](../.config/hk.pkl))*.
  Initially, the Swift moved with the device
  library, so universe's Swift tooling went with it until the first Swift
  package returned. One Cargo workspace stays at the root for the Rust crates.

- **mise stays the build front end.** Each language's own builder builds
  (Cargo, Bun), and mise provides toolchains and a few tasks. Revisit when
  several languages feed each other's builds, or affected-only testing,
  Linux builds or provenance become needs: then the Buck2 direction in
  [research.md](research.md), not an intermediate task runner.

## Sparkle apps: a mise backend plugin, mise as the updater (2026-11-24)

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

## OpenCode from a personal fork, in the user app (2026-11-26)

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

## Sq's OpenSSL pin: one value, a launch check (2026-11-28)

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

## OpenCode (Rune): hash-pinned, no appcast feed (2026-11-28)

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

## Un-notarized sparkle apps: pinned by certificate (2026-12-02)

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

## macOS SDKs: a mise backend plugin from Apple's Software Update catalog (2026-12-06)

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
- Man pages are shown through bat (2026-11-28): `MANPAGER` pipes `man`'s
  output through `col -bx`, which strips the overstriking mandoc marks bold
  and underline with, into bat's man syntax, in Catppuccin Latte or Frappé
  by macOS's appearance (`BAT_THEME=auto:system`). bat's default, asking the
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
  deploys its flavor files into those two directories, and [`packages/catppuccin`](../packages/catppuccin)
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
  steps that would upgrade them from outside mise (`claude_code`,
  `cursor_agent`, `node` in [`packages/cli-tools`](../packages/cli-tools)).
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
  4.1.5 (one copy across the workspace) and Rex API revision 19; its commits
  keep upstream's style so they can merge back. It replaced a hand-written
  client with schemas generated by `rex-codegen`, which had to work around
  Bun percent-encoding spaces in `ws+unix:` URLs (Rex.app's socket is under
  `Application Support`); rex-sdk dials the socket itself through `ws`'s
  `createConnection`, finds macOS's default socket and decodes `$REX_SERVER`.
  Not taken: keeping the in-repo client (a second implementation of the same
  wire contract), depending on upstream directly (unpublished, revision 18
  only, and its `exports` name only an unbuilt `dist/`).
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
  [`scripts/hostname.ts`](../packages/macos-desktop/scripts/hostname.ts). The device's `config.toml` holds only the name: a
  hook there would have to reach the package through `$HOME` and the conf.d
  link, since its `config_root` is `$HOME`. It reads each name and runs
  `sudo scutil --set` (or `defaults write` for NetBIOS) only for those that
  differ, so a settled machine never prompts.
  mise has no hostname key, and settings plugins may not use sudo. Not taken:
  a settings plugin (no root), and setting the names by hand in System
  Settings (not reproducible).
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
  task to [`packages/xdg/scripts/guard.ts`](../packages/xdg/scripts/guard.ts), one function over a table of the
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
- Fine-grained [Tangram](https://www.tangram.dev) + [Effect](https://effect.website)
  build & check graph without replacing language-native toolchains (2026-12-05):
  [`packages/tangram`](../packages/tangram) generates the full Effect 4 runtime
  bundle + upstream declaration mirror in-process (`mise run tangram:build`),
  wraps upstream `tangram_client` (`v0.0.0`) in a `napi-rs` Node-API addon
  (`mise run tangram-native:build`, mirroring
  [`packages/oxlint-effect`](../packages/oxlint-effect)), and powers thin
  per-boundary `tangram.ts` modules across all `packages/*`, `apps/*`, and root
  [`tangram.ts`](../tangram.ts). Sandboxed per-file, per-package, and
  per-test-file checks (`tombi`, `stylua`, `shfmt`, `pkl`, `quint`, `luajit`,
  `tsrs`, type-aware `oxlint`, `bun test`, `node --test`) memoize in Tangram's
  content-addressed XDG store against an immutable `node_modules` / tool layer
  (keeping only host-tool tests that invoke `mise` or Seatbelt-blocked OS
  binaries on the host), while `cargo` and `swift` keep their language-native
  `target/` and `.build/` caches intact. Not taken: hand-rolling a raw HTTP/SSE
  client against `$TANGRAM_DIRECTORY/socket` (no upstream OpenAPI/IDL;
  `tangram_client` is code-first in Rust), smuggling mutable host `target/` /
  `.build/` caches into Tangram, or bypassing `cargo` / `swift` with raw
  compiler invocations.
- Dedicated non-indexed Case-Sensitive APFS build volume on macOS (2026-12-06):
  [`packages/build-volume`](../packages/build-volume) declaratively provisions
  `/Volumes/Build` (`APFSX`, Spotlight disabled via `mdutil -i off`/`-E` +
  `.metadata_never_index`, `.fseventsd/no_log`, Time Machine excluded, hidden in
  Finder) and redirects high-churn reproducible state onto it
  (`TANGRAM_DIRECTORY`, `XDG_CACHE_HOME`, `CARGO_TARGET_DIR`, `RUSTUP_HOME`,
  `CARGO_HOME`). Subdirectory `.metadata_never_index` markers are ignored by
  `mds` on macOS 27.2.1, causing `mds` (35+ GB RSS) and `fseventsd` (~95% CPU)
  storms under Tangram's ~900k-file store. Not taken: manual System Settings
  Spotlight Privacy exclusions (not declarative and does not silence
  `fseventsd`), or a case-insensitive volume (Case-Sensitive APFS preserves
  Linux/Tangram filename parity).
- Library-first TypeScript packages with composable Effect CLIs under
  [`apps/cli-universe`](../apps/cli-universe) (2026-12-06): new TypeScript
  packages expose their library API via subpath exports (`"./*": "./src/*.ts"`),
  export a composable `effect/cli` command (`src/Cli.ts`) + `bin` shim
  (`src/Bin.ts`), and mount into `apps/cli-universe` (`universe <pkg> ...`)
  instead of adding ad-hoc `scripts/` directories. Every `effect/cli` flag must
  declare both a short and a long option, enforced by
  `universe/cli-flag-short-and-long` in
  [`packages/oxlint-plugin-universe`](../packages/oxlint-plugin-universe).
- Aim for 80 columns when wrapping comments (2026-12-12).
  [Zed](../.zed/settings.json) and
  [Neovim](../packages/neovim/files/nvim/init.lua) mark that boundary alongside
  the 100-column guide. [yamllint](../.config/yamllint.yaml)
  checks YAML lines at 80 with its native exceptions for unbreakable values.
  Other formats keep their own width rules.
