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
  - [Trace a rule request](#trace-a-rule-request)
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
| `evaluate(realize(goal, { state, sources }))` | A receipt for a supported artifact, including its digest and materialization path |
| `evaluate({ target: "rules", request, root })` | A rule's answer, a record of how it was computed and a count of reused answers |

## Native build reuse

A build must work even if the native library and generated modules are
missing. The [bootstrap driver](src/bootstrap.blood) bundles the
[declaration](src/Declare.ts) before calling [Cargo](https://doc.rust-lang.org/cargo/).
Run `mise run isomer:build` before invoking Cargo directly on this crate
in a fresh checkout. The [host](src/host.rs) embeds the resulting
`.build/declare.js`. Cargo builds the [binding generator](../blood-effect)
and the archive containing the host, worker and storage library together.
The [import generator](../blood-effect/src/imports.rs) reads Rust exports
and the locked SDK to generate the [storage](src/turso.blood),
[declaration](src/host.blood) and [worker](src/worker.blood) services.
The bootstrap supplies the selected symbols and pointer roles.
[Blood](https://blood-lang.org) links the Isomer library and coordinator
against that storage library and emits a header for the client.

Follow the arrows from each input to the product that consumes it.
The generator and the archive come from the same Cargo invocation.
Only the archive links into the Blood products.

```mermaid
flowchart TD
  accTitle: How the build creates its own bindings
  accDescr: The archive feeds both builds. The generator uses both results.
  js["Declare.ts"] -->|Bun| bundle["declare.js"]
  bundle --> archive["Host and storage archive"]
  rust["Cargo"] --> archive
  rust --> emitter["blood-effect generator"]
  emitter --> imports["Blood imports from Rust"]
  imports --> lib
  imports --> engine
  archive --> lib["Blood library build"]
  archive --> engine["Blood executable build"]
  lib --> dylib["isomer.dylib"]
  lib -->|isomer.h| generate["Generate bindings"]
  engine -->|engine schema| generate
  emitter --> generate
  generate --> service["Native.ts"]
  generate --> schema["Schema.ts"]
```

The library itself stays out of the generated source. [Native.ts](src/Native.ts)
locates it through the active build directory at runtime.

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
bytes and file mode. The host receipt also covers the freshly bundled
declaration. The driver checks that the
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

```mermaid
sequenceDiagram
  accTitle: Two overlapping builds with matching inputs
  accDescr: Only a new completion with matching evidence can be shared.
  participant A as First caller
  participant W as Workspace
  participant B as Second caller
  A->>W: Take exclusive lock
  B->>W: Read previous completion
  Note over B: Wait for lock
  A->>W: Publish new Cargo completion
  A->>W: Finish checks and release lock
  B->>W: Take lock and read completion again
  W-->>B: New completion and receipts
  B->>B: Verify receipts, arguments and environment
  Note over W,B: Matching evidence lets the second caller skip Cargo
  B->>W: Check remaining products and release lock
```

For example, start a third build after both callers exit. It sees the
same completion before and after taking the lock, so it runs Cargo.
All three callers can still reuse the same Blood products.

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

```mermaid
flowchart TD
  accTitle: How Isomer chooses a binding generator
  accDescr: Even cached source goes through formatting, lint and comparison.
  fresh{"Requested --fresh?"} -->|Yes| direct["Direct generation"]
  fresh -->|No| valid{"Active files match receipt?"}
  valid -->|No| direct
  valid -->|Yes| check{"Cached result for this module?"}
  check -->|No| emit["Run generator"]
  check -->|Yes| reuse["Reuse source"]
  direct --> validate["Format, lint and compare both files"]
  emit --> validate
  reuse --> validate
```

Every request collects both sets of [generator inputs](src/Projection.ts).

- The [service](src/Native.ts) depends on the exported declarations,
  service name and relative library URL.
- The [schema](src/Schema.ts) depends on the [protocol declarations](src/protocol.blood).
  Blood derives fields and variants from the types that also encode the messages.

The provenance digest covers the compiler header for the service and
the JSON emitted by `engine schema` for the schema. For Rust imports it
covers the source bytes in the order listed, separated by a zero byte.
The SDK paths refer to the crate resolved by [Cargo.lock](../../Cargo.lock).
These digests identify input bytes. The full generation check also covers
the generator, formatting, service configuration and output bytes.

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

The [standalone text command](src/text.blood) accepts one closed literal.
Its [host](src/host.rs) runs a trusted [Effect program](src/Declare.ts)
in a fresh [QuickJS](https://bellard.org/quickjs/) context. It passes
the intent as data without interpolating input into JavaScript source.
The command checks the version, platforms, instruction, original text
and expected kind before invoking the same [planner](src/plan.blood)
as the client. A private owner lock covers [artifact lookup](src/artifact.blood)
through [Turso publication](src/store.blood). The canonical plan is the
trace for this pure goal. File and trace hashes cover their raw bytes.

For other supported goals, the [work owner](src/work.blood) accepts
the proposal from the development client or the embedded program.
[Admission](src/snapshot.blood) validates the plan and pins the tool
and declared file bytes. [Tree verification](src/tree.blood) follows the
entire manifest before reuse. Only the [transform](src/transform.blood)
runs in a restricted process. Its pipes carry bytes. The parent owns
the journal and verifies the candidate before publication.

| Engine arguments | Input and result |
| --- | --- |
| `realize STATE SOURCES` | Read a proposal from stdin and return a receipt. |
| `submit STATE SOURCES` | Read the same proposal and return the durable admission ticket. |
| `pending STATE` | List queued, running and reconciling tickets. |
| `resume STATE ID` | Use the saved snapshot to complete or verify a result with the same engine. |
| `cancel STATE TICKET` | Revoke the exact JSON ticket before signalling a running worker. |

Use a private mode-0700 state directory. A single executor owns each root.
The [journal](src/work.blood) waits up to two seconds for a competing
database operation. The executor releases that lock during computation.
It takes the lock again to check the current ticket and spawn the worker,
so a committed cancellation fences launch even if the stop file is missing.
An edited destination returns to reconciliation on replay. Restore the
expected content or move the conflicting tree aside before resuming.
Automatic scheduling, collection and recovery after power loss remain open.

For rules, planning and binding projections, the development client uses
a separate transport.
The [generated service](src/Native.ts) describes native calls and the
[generated schemas](src/Schema.ts) describe the domain values.
The [worker message](src/Frame.ts) derives its fields from the call schema,
omitting the output buffer. The [worker](src/Evaluate.ts) allocates that
buffer and passes the generated route and payload to [one entry point](src/entry.blood)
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

### Trace a rule request

Ask whether input 0 is missing. Rule 0 checks for presence and rule 1
negates its answer. The goal selects rule 1. This example supplies
the observation directly, so it needs no file on disk.

```sh
bun packages/isomer/src/Bin.ts evaluate <<'JSON'
{
  "goal": 1,
  "rules": [{ "Present": { "slot": 0 } }, { "Negate": { "child": 0 } }],
  "inputs": [{ "input": "Missing", "tracked": true }]
}
JSON
```

Read `Success.evaluation.records` in order. The first answer is `false`,
the second is `true` and `Success.reused` is zero. Replace `"Missing"`
with `"Denied"`. The reply becomes `{"Failure":{"error":{"Denied":{"slot":0}}}}`.
The parent never gets a Boolean it could negate.

To see the [coordinator](src/coordinator.blood) at work, save the request
and send it twice to the same private directory.

```sh
state=$(mktemp -d /private/tmp/isomer-rules.XXXXXX)
request='{"goal":0,"rules":[{"Present":{"slot":0}}],"inputs":[{"input":"Missing","tracked":true}]}'
printf '%s' "$request" | bun packages/isomer/src/Bin.ts evaluate "$state"
printf '%s' "$request" | bun packages/isomer/src/Bin.ts evaluate "$state"
```

This shorter request asks only for presence. Both answers are `false`.
The first response reports `reused: 0` and the second reports `reused: 1`.
Set `tracked` to `false` and the call takes the local path even with a root.

```mermaid
flowchart TD
  accTitle: Routing a valid rule request
  accDescr: A missing root or untracked input selects fresh evaluation.
  input{"Root supplied and all inputs tracked?"}
  input -->|No| local["Evaluate locally from scratch"]
  input -->|Yes| shared["Send to coordinator"]
  shared -->|Reply| match{"Same engine digest?"}
  shared -->|No reply after retry| error["Unavailable"]
  match -->|No| local
  match -->|Yes| reply["Return coordinator reply"]
```

Only a valid reply from another engine takes the fallback shown here.
A connection failure can instead produce `Unavailable`.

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

To add an isolated worker, implement the [sandbox service](src/sandbox.blood)
as a Blood layer alongside the [transform worker](src/transform.blood). The [contract tests](src/sandbox_tests.blood) swap two
synthetic layers under the same caller. Review the
[backend contract](../../docs/isomer-design.md#replacing-a-sandbox-backend)
before running real actions and the [storage design](../../docs/isomer-design.md#durable-artifacts-and-execution)
for the recovery guarantees a worker would need.
