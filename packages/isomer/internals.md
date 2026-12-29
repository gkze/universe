# Isomer internals

Start with the [walkthrough](README.md) to build Isomer or inspect a plan.
Use this guide to trace a request, explain a rebuild or check a change to
the reuse rules.

<!-- TOC -->
- [Choose a goal](#choose-a-goal)
- [Native build reuse](#native-build-reuse)
  - [Cargo and overlapping requests](#cargo-and-overlapping-requests)
  - [When Blood runs](#when-blood-runs)
  - [Recovery after an interruption](#recovery-after-an-interruption)
- [Binding generation](#binding-generation)
- [Read the build metrics](#read-the-build-metrics)
- [Evaluation boundary](#evaluation-boundary)
- [Evaluation contract](#evaluation-contract)
- [Check a change](#check-a-change)
  - [Bindings and native products](#bindings-and-native-products)
  - [Model and worker experiments](#model-and-worker-experiments)
<!-- /TOC -->

## Choose a goal

The [Effect](https://effect.website) [client](src/Client.ts) takes a
*goal*, a description of the result you want. The
[command line](src/Cli.ts) uses the same client for builds and generation.

| Call | Result |
| --- | --- |
| `evaluate({ target: "build", check, fresh })` | Native products followed by both generated modules |
| `evaluate({ target: "bindings", check, fresh })` | Both modules from the active native products |
| `evaluate(plan(artifact, platforms))` | A validated proposal with direct dependencies, execution requirements and any known content hashes |
| `evaluate({ target: "rules", request, root })` | A rule's answer, a record of how it was computed and a count of reused answers |

## Native build reuse

A build must work even if the native library and generated modules are
missing. The [bootstrap driver](src/bootstrap.blood) starts with
[Cargo](https://doc.rust-lang.org/cargo/), which builds the
[binding generator](../blood-effect) and the storage library together.
[Blood](https://blood-lang.org) links the Isomer library and coordinator
against that storage library and emits a header for the client.

The [build owner](src/Build.ts) holds a macOS file lock throughout the
build. If any native product changes, it stages the library, header,
coordinator and generator together in the inactive directory. Once the
bindings pass validation, a single rename switches `.build/current` to
that directory. Identical products leave the active directory alone.
All `.build` paths here are relative to the [package](./).

Keep the build directories private. Keep sources, configuration and
installations of the [pinned tools](../../mise.toml) and
[Xcode](https://developer.apple.com/xcode/) stable throughout a request,
including time spent waiting for the lock.

### Cargo and overlapping requests

Every standalone build runs Cargo. For each local
[Rust](https://www.rust-lang.org/) crate, the driver saves a *receipt*
that ties the source inventory, manifests and lockfile to the product's
bytes and file mode. It checks that the
[Cargo dependency file](https://doc.rust-lang.org/cargo/reference/build-cache.html#dep-info-files)
lists exactly those sources. This catches edits even when someone restores
the original timestamps. Cargo handles dependencies and build flags.

A missing receipt, a custom build script, an incomplete inventory or an
unknown dependency rule prevents reuse of that crate. The driver checks
for aliases in the private profile before running `cargo clean -p` in
`.build/tracked`. It then requires Cargo to report a rebuild of the
expected artifact. The [inventory tests](src/bootstrap_tests.blood) cover
links and incomplete or ambiguous Cargo reports.

Two overlapping builds can share a Cargo invocation. The second caller
reads the last completion before waiting for the lock. It can use only a
new completion published while it waited. The driver checks both receipts
again and verifies the original request, Cargo arguments and environment.
The second caller never republishes a shared result. Different environments,
failed attempts, missing evidence and `--fresh` all require Cargo. Each
caller still checks the Blood products, bindings and activation separately.

### When Blood runs

The driver skips both Blood builds together only if it can verify the
inputs and the resulting header, library and coordinator. Inputs include
the [workspace](../../workspace.blood), package manifests,
[lockfile](../../package.lock), source paths and contents, compiler,
build environment, SDK and storage archive. Even on a hit, the driver
verifies locked packages offline.

Blood uses the selected developer directory, system executable search
path, home and cache settings, deployment target and reproducibility seed.
Custom compiler and linker environment overrides fall outside this profile.
Cargo inherits the caller's environment except for the private intermediate
directory, deployment target and reproducibility seed.

When changing the workspace, check two constants in the
[driver](src/bootstrap.blood).

- Update `LAYOUT` only after reviewing source roots, dependencies, link
  search paths and which files the compiler includes. The digest covers
  the workspace, lockfile and package manifests in sorted order. Each
  entry contains the repository-relative path, a NUL byte, the file
  contents and another NUL byte.
- Update `TEST_BATCH_COMPILER` only after comparing independent builds
  for test edits and for declarations moved from tests into production.
  Only the verified compiler and default layout allow the driver to
  exclude regular top-level `tests.blood`, `*_tests.blood` and
  `*_spec.blood` files. Keep nested files, inline tests and production
  sources in other packages in the digest.

Compiler history can change the linked bytes even after a source edit
is reverted. An unknown layout, an incomplete inventory or extra local
libraries force a build with an empty compiler store. The writer keeps
at most one digest directory under `.build/compiler` and leaves unrelated
names and links alone.

### Recovery after an interruption

A native writer can outlive its caller. It takes a separate lock and checks
the request path after acquiring it. A successor waits for a surviving
writer. A delayed writer whose request has been replaced exits before
touching the cache. Only the live build owner can publish the writer's
proposed Cargo completion under the workspace lock.

Before changing compiler state, the writer creates `.build/unconfirmed`.
Only the live owner clears it after native success. If it survives a
failure or interruption, the next writer discards all native receipts,
rebuilds both local crates and starts with an empty Blood store. The
previously active products stay available during recovery.

## Binding generation

[Generation](src/Bindings.ts) can use Isomer to build its next set of
bindings. First it checks the digests of the active library, header and
both generated modules against the last successful validation. A missing
or changed file forces direct generation (`bootstrap` mode). The `--fresh`
flag requests direct generation explicitly (`fresh` mode). Otherwise,
`incremental` mode can reuse results independently for each module.

Every request collects both sets of [generator inputs](src/Projection.ts).

- The [service](src/Native.ts) depends on the exported declarations,
  service name and relative library URL.
- The [schema](src/Schema.ts) depends on the protocol declarations.

The [native evaluator](src/projection.blood) compares the exact arguments
and input for the same generator binary, identified by its digest. It
stores successful results in a private [Turso](https://turso.tech/) database
under `.build/projections`. Keep this separate from the rule coordinator.
A file lock covers lookup through commit. If the process exits, the next
caller acquires the lock and checks the store again.

[blood-effect](../blood-effect) formats and lints both candidates in memory
on every run. It checks both destinations before replacing changed files.
Each replacement is atomic, but a failure between writes can leave files
from different builds. Rerun `mise run isomer:bindings` to repair the pair.
With `--check`, stale files fail validation and both destinations stay
untouched. Checks can still update private build state.

## Read the build metrics

Run these commands from the repository root. The first includes the
native build. The second measures binding checks alone. The third gives
a direct generation time for comparison.

```sh
bun packages/isomer/src/Bin.ts build --check --metrics
bun packages/isomer/src/Bin.ts schema --check --metrics
bun packages/isomer/src/Bin.ts schema --fresh --check --metrics
```

| Field | How to interpret it |
| --- | --- |
| `elapsedNs` | Time inside the command in nanoseconds. Measure process startup externally. |
| `mode` | How Isomer chose to generate the bindings. |
| `projections[].reused` | Isomer skipped this generator invocation. |
| `projections[].written` | Isomer replaced the file. Restoring an earlier result can require a write even on a hit. |
| `nativeNs` | Time spent in the native build phase. This and the remaining fields appear only for `build`. |
| `cargoNs` | Time checking local receipts, invalidating stale products and running Cargo if needed. |
| `cargoShared` | This caller skipped Cargo by sharing an overlapping build. |
| `emitterFresh`, `tursoFresh` | Cargo considered each artifact up to date. A shared result reports the original caller's decisions. |
| `discoveryNs` | Time identifying Blood inputs. |
| `excludedTests` | Number of files excluded by the default test batch rule. |
| `bloodReused` | Isomer skipped both Blood builds. |
| `activated` | Isomer switched the active native products. |

To measure savings, warm both paths and alternate the order of
`build --check --metrics` and its `--fresh` counterpart for 15 pairs on
each host. Substitute `schema` to isolate bindings. Retain every sample
and compare paired wall and CPU ratios within each host. Report cold
setup separately. Use the [scorecard](../../docs/isomer.md#scorecard-for-every-step)
to record required and observed work, restorations, duplicate executions,
bytes and manual declarations. A cache hit alone tells you nothing about
time saved.

## Evaluation boundary

The [worker](src/Evaluate.ts) calls the [native functions](src/entry.blood)
through [Bun FFI](https://bun.sh/docs/runtime/ffi). Each synchronous call
borrows private byte buffers. Both binding requests share one worker and
library scope. If a request or reply exceeds the transport limit, only
that request falls back to direct generation.

Blood sets the size limit for [JSON messages](src/protocol.blood). The
[client decoder](src/Protocol.ts) checks the reply tag before returning a
success payload or a typed failure. The [worker limit](src/Frame.ts) bounds
concurrent calls per runtime. Cancelling a wait can leave an admitted
call running. It can finish and publish shared work before the worker exits.
The worker's caller holds a [shared lock](src/Generation.ts) through that
exit, so a build cannot replace the active generation underneath the call.
Binding projections run under the lock their build already holds.

If a build stops between module replacements, the next managed reader
checks the active header, library and both modules against the saved
digests and refuses an incomplete set. Run `mise run isomer:bindings` to
repair it. Restart long-lived clients after interface changes because loaded
modules can remain resident. A standalone installation with a fixed
`.build/current` directory has no writer and needs no build lock.

For rule evaluation, omit `root` to start fresh. Pass the canonical path
of a private directory to share results. Blood starts a local
[coordinator](src/coordinator.blood) on demand and communicates over a
Unix socket. Requests with untracked inputs run locally. The engine
digest identifies which records are eligible. A reply from another
engine triggers fresh local evaluation. Rule evaluation and binding
generation share [publication logic](src/resolve.blood).

## Evaluation contract

A [fresh evaluation](src/evaluate.blood) defines the reference for
[incremental reuse](src/reuse.blood). Given the same goal and the same
view of its inputs, both must return the same answer or error. They must
also agree on which dependencies the computation used. The
[file example](README.md#how-reuse-works) shows why both matter.

1. **Identify the computation.** A goal locates candidate results. Check
   the implementation, schema, platform, toolchain and permissions before
   sharing work. A digest can index candidates. If identity is ambiguous,
   recompute.
2. **Record observations in order.** A computation can use one answer to
   choose its next dependency. Read identity and content from the same
   snapshot. Record absence and directory membership when requested.
   A failed or denied read cannot establish absence. Any result that
   depends on an untracked input is ineligible for reuse.
3. **Validate the current dependencies.** Check each requested input and
   child result in order. On a mismatch, follow the current computation
   and replace obsolete dependencies even if the answer stays the same.
   A parent can reuse its answer if every value and piece of metadata it
   consumed still agrees. Verify that the stored answer follows from the
   record and that each child precedes its parent. Check live destinations
   before acting on them.
4. **Publish a complete record.** Reject cycles along the active path.
   Publish the answer and its supporting evidence together. A failure or
   interruption before publication leaves the last complete record intact.
   The next caller must validate that record against its own inputs.

## Check a change

Run the [verification tasks](../../mise.toml) from the repository root
after [setup](../../README.md#development-setup).

### Bindings and native products

`mise run isomer:integration` compares direct generation with the tracked
files and exercises the [library](src/Native.integration.ts),
[planner](src/Goals.integration.ts) and [coordinator](src/Coordinator.integration.ts).
The [binding tests](src/Bindings.integration.ts) require both generators
to run with an empty store, neither on an unchanged repeat and only the
affected one after an edit. With a valid starting library and bindings,
two concurrent callers must share one cold execution per module.

`mise run isomer:qualify` runs an [independent rebuild](src/Build.integration.ts).
It removes native and generator receipts, then races two clients. They
must share one Cargo invocation and one pair of Blood builds. Changing
one caller's environment requires separate validation. Removing one
crate's receipt must rebuild just that crate. An unconfirmed attempt
must invalidate both crates and the Blood products.

The control starts with empty Cargo target and intermediate directories
and an empty Blood compiler database. It requires identical bytes for
the storage archive, generator, library, header, coordinator and both
generated modules. Compare the archive before linking because the
[package manifest](package.blood) fixes the linker search path. Keep
the inputs and build directory stable throughout the comparison.

### Model and worker experiments

The [model](src/evaluation.qnt) uses [Quint](https://quint-lang.org)
to check 36 input snapshots against 13 cache states, including a cold
start, with and without publication.
Every successor stays in that set. Negative controls reject stale
dependencies, invalid hits, wrong answers and partial publication.
Seeded runs compose 20 steps at a time. The exact hit decisions are
targets for this example. Recomputing conservatively is always allowed.

The model assumes fixed code and permissions, coherent reads, an acyclic
graph and atomic publication. It cannot establish provider correctness,
cycle handling, concurrent ownership, durable recovery or production
behavior.

The worker model compares all nine execution and target pairs against
one another with three prior observations and five current outcomes.
It varies tools, SDKs, arguments, input trees and permissions independently.
Removing any one of eleven required proofs must prevent publication.
The [storage contract](../../docs/isomer-design.md#storage-and-execution-contract)
also checks stale ownership after restore, split copies of the file and
trace, and rejection of incomplete or unauthorized publication. These
checks assume an honest source of evidence.

After building the archive, run the [macOS sandbox probe](src/seatbelt_tests.blood)
and [storage experiment](src/artifact_tests.blood) in disposable directories
with the following command.

```sh
BLOOD_NO_VERDICT_CACHE=1 blood test isomer bloodeffect
```

To prototype an isolated worker, implement the [sandbox service](src/sandbox.blood)
as a Blood layer. The [contract tests](src/sandbox_tests.blood) swap two
synthetic layers under the same caller. Review the
[backend contract](../../docs/isomer-design.md#replacing-a-sandbox-backend)
before running real actions and the [storage design](../../docs/isomer-design.md#durable-artifacts-and-execution)
for the recovery guarantees a worker would need.
