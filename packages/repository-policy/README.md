# Repository policy

Run `universe repository-policy <command> -- FILE…` from the repository root.
[Policy](src/Policy.ts) reports file and line numbers without quoting source text.
Device and user names come from [apps](../../apps). Every checked app and
package needs a regular `README.md` file at its root.
The [documentation checks](../../docs/architecture.md#quality-gates)
validate links and contents lists separately.

- [hk](../../.config/hk.pkl) runs `check` for every file diagnostic: layout,
  deployment paths, signing selectors, private addresses, top-level scripts and
  tools directories, personal fork selectors, cask appdir policy and `npm:`
  tools in `mise.toml`. It reads [Git](https://git-scm.com/) profile addresses
  in memory. Missing profiles produce a warning. The independently deployed
  [skills](../skills) keep their script entrypoints.
- `packaging` runs the packaging checks only (scripts, forge, user-appdir and
  npm-in-mise) without loading profiles or inspecting layout.
- `diagnose` combines both sets of file diagnostics without reading local profiles.
  Documentation may link to deployments and attribute upstream work.
- [Owner tests](src/Tests.ts) run through `lua` and `affected` for changed files.
  The full slow suites cover dependencies across package boundaries.

Run `mise run repository-policy:grammars` to check the shared
[Blood grammar pin](package.json) against [Zed](../zed-blood) and
[Neovim](../neovim). Append `-- --write` to refresh generated editor files
with the [grammar generator](src/Grammars.ts).

## Verification evidence

Run these commands at the repository root after setup. Save standard output
outside the checkout. Consumers can decode each JSON report with
[`VerificationReport`](src/Evidence.ts) from `@universe/repository-policy/Evidence`.

- `universe repository-policy measure DIRECTORY` creates a new directory with
  three profiles and a manifest. It runs the planner owner suites, the
  [LuaJIT](https://luajit.org/) plugin tests and the selected
  [Blood](https://blood-lang.org) decisions. Use an absent path outside the
  checkout. A changed source digest during collection invalidates the run.
- `universe repository-policy measure-all DIRECTORY` adds the
  [native Meerkat suites](src/NativeCoverage.ts) on macOS 27 with
  [Swift](https://www.swift.org/) 6.4 and a provisioned
  [Rust](https://www.rust-lang.org/) nightly with `llvm-tools-preview`.
  The isolated [Meerkat](../meerkat) package exercises the network filter,
  kit, IPC, agent, rule files, app models, selected daemon services, release
  versions and archive replacement. It excludes the store, full daemon,
  application views, CLI and live extension. The standalone watchdog profile
  includes inline tests.
- `universe repository-policy measure-rust DIRECTORY` runs the
  [Cargo suites](src/RustCoverage.ts) in fresh target directories. Provision
  the same nightly and [cargo-llvm-cov](https://github.com/taiki-e/cargo-llvm-cov)
  via mise. Prefix the command with
  `mise exec aqua:taiki-e/cargo-llvm-cov@0.9.4 --`.
  Prepare the [generated runtime inputs](../meerkat/README.md#generating-the-rule-runtime)
  first. Run from the repository root. The collector enters each workspace
  so Cargo reads its own configuration. Counts include inline tests. The
  runtime and standalone watchdog profiles overlap. Compare them separately.
- `universe repository-policy swift-mutations` runs the
  [Swift controls](src/SwiftMutations.ts) on a provisioned Mac. They check
  admission across an actor suspension, power assertion lifetimes and
  crash-loop thresholds. Each control runs one test before and after mutation.
- `universe repository-policy coverage-check` collects the three default
  profiles afresh and checks the [per-file baselines](src/Measurement.ts).
  Review each change to the counts with its source diff. A missing metric,
  smaller denominator or lower hit rate fails the check.
- `universe repository-policy coverage-check-all` adds fresh native runs
  and checks watchdog branches plus crash guard, flow ledger, effect admission
  and power assertion lines. The larger Cargo and Swift mutation campaigns
  run separately. The default slow hook uses
  `coverage-check` so it needs neither nightly nor live hardware sampling.
- `universe repository-policy mutations` runs the
  [TypeScript controls](src/Mutations.ts) for volume repair, developer tools,
  path boundaries and power settings. It also forces each selected decision
  to both constants in turn.
- `universe repository-policy autobrain-mutation` restores the overlapping-match
  bug in a disposable [Autobrain](../autobrain) source tree and runs the
  [redaction property](../autobrain/src/autobrain_tests.blood) with the
  Blood verdict cache disabled.
- `universe repository-policy coverage DIRECTORY` imports
  [LCOV](https://github.com/linux-test-project/lcov) summaries and inventories
  source files in [apps](../../apps) and [packages](..), including untracked
  files visible to Git.

For raw LCOV on standard output, use `lua-coverage` or `blood-coverage`.
The [Lua hook](src/Coverage.lua) enumerates bytecode lines in nested functions
with the JIT disabled. The [collector](src/LuaCoverage.ts) merges hits from
fresh interpreters, including the publication contract for each projected
helper. Only top-level plugin libraries enter that denominator.

The [Blood probes](src/Probes.ts) count both outcomes of selected pure
conditions in [Autobrain](../autobrain) and [JSON Pointer](../json-pointer).
After a clean test, each probe inserts an assertion in an isolated workspace.
Only a trap at the inserted line establishes a hit. A passing test leaves that
outcome unobserved. Compiler errors and unrelated failures invalidate the run.
These counts describe the listed conditions only.

Each control checks a clean baseline and changes one unique expression in a
temporary copy. A kill requires the named test to fail an assertion. A passing
mutant survives. Timeouts, invalid runs and untested changes stay separate.
A completed mutation run exits unsuccessfully if any control escapes detection.
The snapshot covers the source, test and substitution for each control or the
copied workspace inputs and substitution for [the Blood control](src/AutobrainMutation.ts).
These checks sample specific defects. They do not estimate a project-wide kill rate.

For coverage, collect successful runs from one input snapshot. For example, run
`bun test packages/repository-policy/src --coverage --coverage-reporter=lcov --coverage-dir=DIRECTORY`
with [Bun](https://bun.sh). Place `profiles.json` beside `lcov.info` with a
nonempty array of [profile descriptors](src/Evidence.ts). Replace the example
version and snapshot with the actual tool version and a shared identifier for
the tested inputs, including local changes.

```json
[
  {
    "suite": "policy",
    "tool": "bun",
    "version": "example-version",
    "config": "owner tests with LCOV",
    "artifact": "lcov.info",
    "snapshot": "example-source-digest",
    "durationMs": null
  }
]
```

Give each suite a unique name. Export native profiles with
[llvm-cov](https://llvm.org/docs/CommandGuide/llvm-cov.html#llvm-cov-export),
remove dependency records and strip the checkout prefix from source paths.
Each record needs a repository-relative `SF`, at least one pair of found and hit
counts and an `end_of_record`. Merge repeated runs with their native tool first.
The [importer](src/Coverage.ts) checks summary counts and hashes each artifact.
It trusts the supplied snapshot identity and uses the current checkout for the
inventory. Verify the tested source bytes before comparing remote profiles.

Read each suite separately. The totals exclude test files, declarations,
manifests and generated bindings identified by the inventory. Inline tests
remain in their source file. Missing metrics read `unavailable`, zero sites
have no percentage, and `unobserved` lists eligible files absent from every
profile. Neither an unobserved file nor a missing metric contributes to a
percentage. Profiles may overlap and use different definitions of a line,
function or branch. Never add percentages across suites or use them to skip tests.
