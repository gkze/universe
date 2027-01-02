# Isomer internals

Start with the [walkthrough](README.md) to build Isomer or inspect a plan.
Use this guide to trace a request, explain a rebuild or check a change to
the reuse rules.

<!-- TOC -->

- [Choose a goal](#choose-a-goal)
- [Load a declaration](#load-a-declaration)
- [Native build reuse](#native-build-reuse)
  - [Cargo and overlapping requests](#cargo-and-overlapping-requests)
  - [When Blood runs](#when-blood-runs)
  - [Recovery after an interruption](#recovery-after-an-interruption)
- [Binding generation](#binding-generation)
- [Read the build metrics](#read-the-build-metrics)
- [Evaluation boundary](#evaluation-boundary)
  - [Trace a rule request](#trace-a-rule-request)
- [Durable owner and shared reuse](#durable-owner-and-shared-reuse)
  - [Production owner](#production-owner)
  - [Glossary of recurring terms](#glossary-of-recurring-terms)
  - [Shared reuse boundary](#shared-reuse-boundary)
  - [Platform descriptors](#platform-descriptors)
- [Evaluation contract](#evaluation-contract)
- [Repository declarations, checks and device composition](#repository-declarations-checks-and-device-composition)
  - [Repository project manifests](#repository-project-manifests)
  - [Repository check catalog](#repository-check-catalog)
  - [Shared workers and transfers](#shared-workers-and-transfers)
  - [Disposable activation and composition](#disposable-activation-and-composition)
- [Check a change](#check-a-change)
  - [Bindings and native products](#bindings-and-native-products)
  - [Model and worker experiments](#model-and-worker-experiments)

<!-- /TOC -->

## Choose a goal

The [Effect](https://effect.website) [client](src/Client.ts) takes a
_goal_, a description of the result you want. Compose artifacts with
[Goals](src/Goals.ts). Import `plan` and `realize` from
[Requests](src/Requests.ts) to choose how to evaluate them.

The [CLI](src/Cli.ts) admits [bootstrap declarations](src/Bootstrap.ts)
only in the provider project. It passes the invocation policy directly
to [Build](src/Build.ts). The [named goal examples](README.md#evaluate-a-named-goal)
show how to run `build` for native products and both modules or `bindings`
to generate from active products. A clean checkout can build before
either generated module exists.

| Call                                           | Result                                                                                             |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `evaluate(plan(artifact, platforms))`          | A validated proposal with direct dependencies, execution requirements and any known content hashes |
| `evaluate(realize(goal, { state, sources }))`  | A receipt for a supported artifact, including its digest and materialization path                  |
| `evaluate({ target: "rules", request, root })` | A rule's answer, a record of how it was computed and a count of reused answers                     |

## Load a declaration

The [CLI](src/Cli.ts) resolves `eval <name>` through the
[manifest reader](src/Manifest.ts). It parses [Isomer.ts](Isomer.ts)
and its imports with [Acorn](https://github.com/acornjs/acorn).
The [interpreter](src/Interpret.ts) visits every initializer. It accepts
named imports, constants, strings, arrays of string literals, records
and member selection. The [constructor checks](src/Construct.ts) admit
selected file and directory operations, named tool requirements,
`invoke`, `bootstrap` and `Object.freeze`. A project cannot import
arbitrary packages, call host functions or run a script at load time.

Trusted callers can use the [Swift](https://www.swift.org/)
[recipe](src/Swift.ts) directly. The separate
[discovery command](src/SwiftDiscovery.ts) runs
[SwiftPM](https://www.swift.org/documentation/package-manager/) on a
trusted package and emits [handles](../meerkat/src/SwiftExecutables.ts)
using `Files.requiredTool`, `Files.workspace` and `invoke`. Loading a
handle requires no Swift-specific interpreter operation. The generated
inventory digest identifies the sorted names in each namespace. The
discovery check compares the complete generated source.

A local alias must resolve through the project's `package.json` to a
single file under `src/`. The reader rejects links, nested package scopes,
ambiguous wildcards and cycles. It limits reads to 128 KiB in total,
32 files and 12 levels of imports. Expression depth and cumulative
expansion have separate limits so sharing a wide constant cannot amplify
work indefinitely.

Inspection returns the selected name, hashes of the exact input bytes,
any required absence of a nested package configuration, and the language,
parser, runtime and provider versions or digests. The provider digest
covers the loader, interpreter, constructor checks, graph and bootstrap
declarations and [package metadata](package.json). Relocating the project
preserves the declaration digest. Editing a helper, generated selector
or import map changes it, even if the selected plan stays equal. This
evidence covers declaration loading only. It cannot certify native
membership, source contents, a stable snapshot during concurrent edits
or the full execution environment.

The loader rereads each recorded file and required absence after discovery.
For a named realization, the [CLI](src/Cli.ts) also forwards the reads
through the generated [checked proposal](src/Schema.ts). The
[worker](src/snapshot.blood) checks them before staging any source.
After capturing the sources it reopens the project root, rechecks the
declaration and verifies each distinct source path against the captured
bytes. Repeated paths consume the normal expansion budget. Different
paths remain independent even when they initially contain identical data.

A detected change stops admission before a new journal entry or receipt.
A late failure can leave unreferenced staged objects. Only a missing final
component under an opened parent counts as absent. Links, denied reads
and missing parents cannot prove absence. Native input files must be
regular and singly linked. A helper with a second hard link can pass
inspection but fail realization.

**Keep inputs stable during unpinned capture.** Repeated reads detect persistent
drift. A writer can alternate two revisions and reproduce the same mixed
pair on both passes. Neither rereads nor a digest provide filesystem
snapshot isolation. The trusted bootstrap still requires stable source
and tool inputs for its full run. Once admitted, replay uses pinned bytes.
A declaration check does not grant permission to reopen the source root
on resume. The [bounded model](src/evaluation.qnt) assumes a complete
read set. The CLI constructs it for supported manifests. A caller that
passes its own list establishes only the checks it supplies.

To pin a named artifact, take the complete `revision` from a successful
realization under stable inputs. Its two parts are the declaration digest
and the job ID, separated by a dot. The [CLI](src/Cli.ts) checks the
first against the current selection. The [owner](src/work.blood)
compares the second with the exact staged snapshot before journal
admission. That snapshot includes the engine digest, proposal and
ordered input references. The [client](src/Rules.ts) passes the expected
ID beside the payload so pinning consumes no additional frame bytes.
Library callers can supply `snapshot` alone to check just the job ID.

A pin constrains what may execute even if the checkout changes repeatedly.
It cannot tell whether a pair collected from a changing checkout ever
existed together. Trust the pair as a unit. Keep the installed provider
and engine stable. A different selector with the same proposal can reuse
the same job on an unpinned call but cannot satisfy the old revision.
Inspection, planning and bootstrap reject pins.

For initial selection from a known [directory](src/tree.blood), the
[client](src/Rules.ts) gives the engine a private, empty temporary parent.
The internal `project` command checks that parent and the state directory
are disjoint. It verifies each manifest and object, creates each new file
exclusively and compares the complete expansion with the tree before
returning its digest. This copy is disposable. Only the ordinary publication
path syncs durable results. A raw caller must discard the whole parent
on error. The CLI scopes cleanup over admission and failure. Abrupt process
death can leave private temporary files. Never reuse them.

The named reader then uses the same confined loader, evidence checks
and snapshot as a checkout. The tree digest selects the input and stays
outside the job key. An independently trusted root and an exclusively
owned temporary directory are required. The provider installation must
remain stable. This path grants no trust to tools inside the tree and
cannot bootstrap, plan or inspect. The [project tests](src/Project.integration.ts)
compare a fresh checkout, sibling changes, mismatched pins and corruption.

Only after selection does the client evaluate the goal. An artifact
defaults to an ARM64 [macOS](https://www.apple.com/macos/) plan.
Supplying a state directory requests realization of supported artifacts.
Bootstrap requires the provider's own directory and rejects a state
directory.
The [CLI tests](src/Manifest.integration.ts) exercise both positive and
negative paths. The wire command `evaluate` and trusted `swift` discovery
remain separate while those operations lack general declarations.

The [declaration](src/Declaration.ts) lists child instructions before
their parent. The [planner](src/plan.blood) reconstructs and validates
edges independently. Each dependency is an earlier step index local to
that proposal. Literal files get a hash of a type tag and the bytes. Tree
identities hash a different tag and sorted names paired with child
hashes. A pending child leaves its tree pending. These identities serve
planning. The [object store](src/artifact.blood) checks the actual bytes
of each saved file and [directory manifest](src/tree.blood) separately.

Both `Action` and `Invoke` consume a tool and an input directory.
`Action` names its output. `Invoke` requests an executable or directory
that a provider must locate and verify. A nonempty target list must
include the requested target. A tool declared by path must specify the
execution platform. A target executable can travel inside an input tree
but cannot fill a tool slot. The [application recipe](src/Application.ts)
uses these operations to expose both tools in the
[app plan](README.md#plan-a-computation).

```mermaid
flowchart TD
  accTitle: How a named artifact reaches the planner and owner
  accDescr: Inspection ends at the loader. Execution requires admission.
  project["Project and imported declarations"] --> load["Read and validate"]
  load -->|Inspect| evidence["Return kind and declaration evidence"]
  load -->|Plan| plan["Validate proposal in Blood"]
  load -->|Realize| admission["Check proposal and project reads"]
  admission -->|Unmet requirement| refuse["Refuse execution"]
  admission -->|Supported| capture["Capture inputs and check again"]
  capture --> journal["Admit snapshot to journal"]
```

## Native build reuse

A build must work even if the native library and generated modules are
missing. The [bootstrap driver](src/bootstrap.blood) bundles the
[declaration](src/Declare.ts) before calling [Cargo](https://doc.rust-lang.org/cargo/).
Run `mise run isomer:build` before invoking Cargo directly on this crate
in a fresh checkout. The [host](src/host.rs) embeds the resulting
`.build/declare.js`. Cargo builds the [binding generator](../blood-effect)
and the archive containing the host, worker and storage library together.
The [import generator](../blood-effect/src/imports.rs) reads Rust exports
[MVCC](src/mvcc.blood), [declaration](src/host.blood) and [worker](src/worker.blood) services.
The bootstrap supplies the selected symbols and pointer roles.
The [core bridge](src/mvcc.rs) distinguishes write conflicts from SQL errors.
Its Rust enum supplies the numeric statuses for the [Blood tests](src/mvcc_tests.blood).
The [production owner](src/owner.blood) stores all durable state in `store/owner.db`.
[Blood](https://blood-lang.org) links the Isomer library and coordinator
against that storage library and emits a header for the client.

Follow the arrows from each input to the product that consumes it.
The generator and the archive come from the same Cargo invocation.
Only the archive links into the Blood products.

```mermaid
flowchart TD
  accTitle: How the build creates its own bindings
  accDescr: The archive feeds both builds. The generator uses both results.
  core["Goals and Requests"] --> js["Declare.ts"]
  js -->|Bun| bundle["declare.js"]
  bundle --> archive["Host, worker and storage archive"]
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

To verify a complete read-only installation on macOS, run
`bun packages/isomer/src/Bin.ts bindings -p packages/isomer --fresh --check`
from the workspace root. Include a regular `.build/owner` file and the
matching `.build/binding-seed` from the build. The [shared lock](src/Generation.ts)
opens the owner for reading and checks the locked descriptor. Writers
still require write access. The command regenerates both modules in
memory and compares them with the installed files. A missing owner or
an invalid seed requires a writable build to repair. Incremental binding
checks also need a writable projection store.

Keep the build directories private. Keep sources, configuration and
installations of the [pinned tools](../../mise.toml) and
[Xcode](https://developer.apple.com/xcode/) stable throughout a request,
including time spent waiting for the lock.

The [independent comparison](src/BuildReference.ts) builds each Blood
output group with its own database and cache directory. It disables
daemon and object cache reuse and checks the compiler profile. Require
a cold query store, positive compilation, no artifact hit and zero local,
backing and host object hits. A new database alone can still produce
zero compilations. Timed `--fresh` calls bypass Isomer reuse and may
use native compiler caches. Keep those measurements separate from the
independent comparison. Use one creation mask throughout a comparison.
An existing Cargo product can keep its mode across `--fresh`. A later
rebuild under a different mask can change that mode even when the bytes
match, invalidating a Blood input or triggering activation.

### Cargo and overlapping requests

Every standalone build runs Cargo. For each local
[Rust](https://www.rust-lang.org/) crate, the driver saves a _receipt_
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

The same Cargo artifact stream must name exactly one SDK library and
its absolute manifest path. The [import generator](src/bootstrap.blood)
uses that crate's sources. A second dependency query could select a
different graph. The completion proof also covers this path.

The generator reads the Rust sources on stdin. For each service the driver
checks the generator binary, exact arguments, the banner containing the
stdin digest, and the output path, mode and bytes. A change to one service
can spare both other invocations. Generate all misses and check all
destinations before replacing any file. Each replacement is atomic.
An interrupted batch needs another run. Keep `--fresh` as the direct
control. If the [emitter](../blood-effect/src/imports.rs) starts reading
anything else, extend the proof or disable this optimization.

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

The driver checks one input inventory and two output groups. Each proof
includes the invocation arguments, output paths, modes and bytes. The
header and library form one group. The executable forms the other.
Any hit requires offline package verification. The driver publishes
both proofs together under the writer lock.
A missing active file can be restored from a verified candidate without
compilation. A symlink in place of an active file stops the build.

For each miss in `.build/candidate`, the driver checks receipts from
both saved generations against the requested input digest. It tries the
matching proofs on the original candidate files first. If the bytes
are intact, a lost receipt costs no file replacement. Otherwise it
copies regular files from a matching slot and verifies the entire group
at the compiler's output paths. A partial copy cannot certify a group.
The driver discards unverified outputs and invokes only the compiler
operations that still lack proof. An exact revert can restore both groups.

On a successful restoration, leave the saved engine in place only when
it matches the verified candidate in type, mode, bytes and ownership and
both names identify singly linked files. The macOS driver asks
`/usr/bin/stat` for ownership and link count because Blood's portable
metadata lacks those fields. A hard link or missing evidence forces a private
copy. Always copy the remaining products. The activation criteria stay
the same.

The emitter still comes from the current Cargo request. Activation still
requires checking the projections. No compiler database or extra artifact
copy is retained for the older slot. A third distinct activation evicts
the first. An interrupted attempt invalidates both slot receipts. A
successful build can restore the active receipt after comparing the
active bytes and modes, even when no activation is needed.

With `--fresh`, the driver always invokes both Blood commands. It leaves
verified files available to the compiler's own freshness checks. It removes
unverified outputs first so a stale symlink cannot redirect the compiler.
The independent rebuild uses an empty directory for both products.

Inputs include the [workspace](../../workspace.blood), package manifests,
[lockfile](../../package.lock), source paths and contents, compiler,
build environment, SDK and storage archive.

Blood uses the selected developer directory, system executable search
path, home and cache settings, deployment target and reproducibility seed.
Custom compiler and linker environment overrides fall outside this profile.
Cargo inherits the caller's environment. The driver selects a private
intermediate directory, a deployment target and a reproducibility seed.
The [bootstrap client](src/Build.ts) supplies default Cargo build flags
to remap registry and [Git](https://git-scm.com/) dependency sources under `/cargo`. On macOS
it asks the linker to omit debug paths before computing the UUID for
the [stripped profile](../../Cargo.toml). This leaves the UUID and the
signature in the bytes checked by [qualification](src/BuildReference.ts).

An explicit `CARGO_BUILD_RUSTFLAGS`, including an empty value, takes
precedence. Cargo can select other flags through target configuration,
`RUSTFLAGS` or `CARGO_ENCODED_RUSTFLAGS`. Skip the defaults for a missing
or relative Cargo home or one containing whitespace or the Rust flag
separator. Keep those builds local until their products independently
match. Never infer equivalent toolchains from remapped paths.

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
proposed Cargo completion under the workspace lock. The request file and
binding certificate are private entries. Writers replace any symbolic link
at either name. A linked certificate cannot authorize incremental binding
generation, even when its target has the expected bytes.

Before changing compiler state, the writer creates `.build/unconfirmed`.
Only the live owner clears it after native success. If it survives a
failure or interruption, the next writer discards all native receipts,
rebuilds both local crates and starts with an empty Blood store. The
previously active products stay available during recovery.

## Binding generation

[Generation](src/Bindings.ts) can use Isomer to build its next set of
bindings. The [generation receipt](src/Generation.ts) records the header
and library together, the executable engine, the emitter and both
generated modules. Only a successful build can certify new native bytes.
After upgrading from a shorter receipt, run `mise run isomer:build`.

A bindings-only request verifies all four native products before running
either executable, including with `--fresh`. A read-only check also requires
an intact pair of regular generated modules matching the receipt. A writer
can repair missing or changed modules by direct generation (`bootstrap`).
Use `--fresh` to request direct generation explicitly (`fresh`). Otherwise,
`incremental` mode can reuse results independently for each module.

```mermaid
flowchart TD
  accTitle: How Isomer chooses a binding generator
  accDescr: Even cached source goes through formatting, lint and comparison.
  allowed{"Native checks passed?"} -->|No| reject["Refuse request"]
  allowed -->|Yes| fresh{"Requested --fresh?"}
  fresh -->|Yes| direct["Direct generation"]
  fresh -->|No| valid{"Generated modules match receipt?"}
  valid -->|No| direct
  valid -->|Yes| check{"Cached result for this module?"}
  check -->|No| emit["Run generator"]
  check -->|Yes| reuse["Reuse source"]
  direct --> validate["Format, lint and compare both files"]
  emit --> validate
  reuse --> validate
```

Every request collects both sets of [generator inputs](src/Projection.ts).
The [header reader](../blood-effect/README.md#build-and-check) uses the
Swift installation selected when the workspace environment was activated.
This saves a tool lookup. It still runs Clang on the current header.
The reader excludes the host's standard include directories, inherited
environment and driver configuration. [Toolchain trials](../../docs/isomer.md#toolchain-identity-costs)
show why a pinned directory can still change between calls.

For incremental generation the [client](src/Projection.ts) starts one
private `engine bindings` process from the same generation as the emitter.
The engine opens with its declarations and frame limit in a
[generated session message](src/protocol.blood). The client sends one
normalized JSON line at a time. It runs the emitter directly if the
encoded request would reach the limit, counting UTF-8 bytes without
the newline. Large observations that cannot fit even before JSON
escaping skip encoding altogether. The engine still enforces the limit
independently and drains an oversized line before reading another.

Only requests sent to the engine consume a zero-based reply index.
An oversized reply consumes its index before the client runs the
emitter directly. Both fallbacks use the original input. A failure stops
the batch before the next demand. The build owner holds the generation
lock throughout. The [engine](src/projection.blood) releases the store
lock between demands.

After both results the client closes standard input and requires a blank
line, EOF and a successful exit before either destination can change.
Each queue write, reply and shutdown has a 30-second deadline. The scope
releases the child before removing its private `TMPDIR` under the
projection store. A cold publication can require a temporary file even
when warm hits work without one. [Process tests](src/Projection.integration.ts)
confine writes during first publication and verify cleanup on success,
failure, timeout and cancellation. An abrupt parent exit may leave scratch
directories. Later workers create unique directories and ignore old ones.
Bootstrap and `--fresh` still read declarations from `engine schema` and
run the emitter directly.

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
bun packages/isomer/src/Bin.ts build -p packages/isomer --check --metrics
bun packages/isomer/src/Bin.ts bindings -p packages/isomer --check --metrics
bun packages/isomer/src/Bin.ts bindings -p packages/isomer -f -c -m
```

| Field                           | How to interpret it                                                                                                                                                                                                     |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `elapsedNs`                     | Time inside the command in nanoseconds. Measure process startup externally.                                                                                                                                             |
| `mode`                          | How Isomer chose to generate the bindings.                                                                                                                                                                              |
| `projections[].reused`          | Isomer skipped this generator invocation.                                                                                                                                                                               |
| `projections[].written`         | Isomer replaced the file. Restoring an earlier result can require a write even on a hit.                                                                                                                                |
| `bindingLaunches`               | Count immediate child starts by tool. `observe` inspects the header, `direct` counts direct emissions and `worker` counts emissions inside the engine. An oversized reply can cost both a worker and a direct emission. |
| `nativeNs`                      | Time spent in the native build phase. This and the remaining fields appear only for `build`.                                                                                                                            |
| `nativeLaunches`                | Count the bootstrap, bundle, Cargo builds and cleans, import generation, Blood builds and offline fetches. Exclude platform discovery and subprocesses inside those tools.                                              |
| `cargoRebuilt`                  | Count nonfresh Cargo compiler artifacts for this request, including dependencies. Zero can mean either a fresh Cargo result or no invocation. Check `nativeLaunches.cargoBuild` to distinguish them.                    |
| `cargoNs`                       | Time preparing the declaration, checking local receipts and running Cargo if needed.                                                                                                                                    |
| `cargoShared`                   | This caller skipped Cargo by sharing an overlapping build.                                                                                                                                                              |
| `emitterFresh`, `tursoFresh`    | Cargo considered each artifact up to date. A shared result reports the original caller's decisions.                                                                                                                     |
| `importsNs`                     | Time checking or generating Rust imports. Earlier measurements included this in `cargoNs`.                                                                                                                              |
| `importsReused`                 | Services for which the driver omitted the generator invocation.                                                                                                                                                         |
| `libraryReused`, `engineReused` | Whether the driver skipped the joint library and header build or the coordinator build, respectively.                                                                                                                   |
| `discoveryNs`                   | Time identifying Blood inputs.                                                                                                                                                                                          |
| `excludedTests`                 | Number of files excluded by the default test batch rule.                                                                                                                                                                |
| `bloodReused`                   | Isomer skipped both Blood builds.                                                                                                                                                                                       |
| `bloodRestored`                 | At least one group used a saved generation's proof. This can be true while the other group recompiles and `bloodReused` is false. An ordinary warm hit reports false.                                                   |
| `activated`                     | Isomer switched the active native products.                                                                                                                                                                             |

The [warm comparison](src/Warm.integration.ts) alternates a direct
`--fresh` run with an incremental run after warming both paths. Each
pair uses `--check --metrics` in new processes. The [process timer](src/BuildMeasurement.ts)
also serves the [edit and revert comparisons](src/Transitions.integration.ts).
It records wall time and adds user and system time for CPU comparisons.
Keep the raw pairs separate by host and workload. Report cold setup
separately.

Run `mise run isomer:warm` for bindings or set `ISOMER_WARM_TARGET=build`
to include native work. For 15 pairs, read ranks 4, 8 and 12 of each
sorted set of incremental-to-direct ratios. If the interval straddles
the [budget](../../docs/isomer.md#comparison-targets), repeat once
with `ISOMER_WARM_PAIRS=31` and read ranks 10, 16 and 22. Require both
upper bounds to meet the target. Check the independent reconstruction
separately with `mise run isomer:qualify`.

Use the [scorecard](../../docs/isomer.md#scorecard-for-every-step)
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
through [owner publication](src/owner.blood). The canonical plan is the
trace for this pure goal. File and trace hashes cover their raw bytes.

For other supported goals, the [work owner](src/work.blood) accepts
the proposal from the development client or the embedded program.
[Admission](src/snapshot.blood) validates the plan on ARM64 macOS and
pins the declared bytes. It accepts literal files, selected source files,
trees, one-file [WebAssembly](https://webassembly.org/) transforms and
delivery to a single name under private state. A workspace, native tool
path, required tool name or unresolved invocation makes the whole job
unavailable before staging. A plan grants no execution authority.
[Tree verification](src/tree.blood) follows the
entire manifest before reuse. Only the [transform](src/transform.blood)
runs in a restricted process. Its pipes carry bytes. The parent owns
the journal and verifies the candidate before publication.

Within one admitted tree, two actions with the same program and input
object references can share one successful transform. The worker receives
only the bytes. The tree supplies each requested output name separately.
The producer, platforms, policy and ticket stay fixed for the attempt.
The evaluator discards these results on return or failure. A later attempt
starts empty. Durable replay still verifies the entire published tree.

| Engine arguments                  | Input and result                                                                                               |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `realize STATE SOURCES`           | Read a proposal from stdin and return a receipt.                                                               |
| `realize STATE SOURCES --checked` | Read a proposal and nonempty project observations from stdin. Check them before admission, including on a hit. |
| `submit STATE SOURCES`            | Read a plain proposal and return the durable admission ticket.                                                 |
| `pending STATE`                   | List queued, running and reconciling tickets.                                                                  |
| `rekey STATE`                     | Rotate pending tickets together after an offline restore and return the replacement tickets.                   |
| `resume STATE ID`                 | Use the saved snapshot to complete or verify a result with the same engine.                                    |
| `cancel STATE TICKET`             | Revoke the exact JSON ticket before signalling a running worker.                                               |

An intact restart preserves each [admission](src/work.blood). A new
admission or retry draws a fresh 32-byte nonce. The ticket, worker and
stop file carry it so that reusing a numeric generation and attempt after
database loss cannot by itself revive an old cancellation.

An exact rollback restores the nonce too. Keep clients disconnected and
workers stopped while restoring state. Run `engine rekey STATE` before
reopening a restored or uncertain root. The engine holds both locks and
[commits all pending replacements together](src/owner.blood). If the
command fails or loses its reply, keep the root offline and run it again.
Use only the last returned tickets. An older journal without nonces fails
closed. Keep it with its original engine and start the new engine with
a fresh root.

Use a private mode-0700 state directory. A single executor owns each root.
The [journal](src/work.blood) waits up to two seconds for a competing
database operation. The executor releases that lock during computation.
It takes the lock again to check the current ticket and spawn the worker,
so a committed cancellation fences launch even if the stop file is missing.
The [Wasm worker](src/transform.blood) uses the same revocation operation
for direct sandbox cancellation. If signalling fails, the ticket stays
revoked. Retrying can recreate the marker. A successful cancellation
does not confirm that an already running child has exited.
An edited destination returns to reconciliation on replay. Restore the
expected content or move the conflicting tree aside before resuming.
Automatic scheduling, collection and recovery after power loss remain open.

For rules and planning the development client uses a separate transport.
The [generated service](src/Native.ts) describes native calls and the
[generated schemas](src/Schema.ts) describe the domain values.
The [worker message](src/Frame.ts) derives its fields from the call schema,
omitting the output buffer. The [worker](src/Evaluate.ts) allocates that
buffer and passes the generated route and payload to [one entry point](src/entry.blood)
through [Bun FFI](https://bun.sh/docs/runtime/ffi). Each synchronous call
borrows private byte buffers.

Blood sets the size limit for [JSON messages](src/protocol.blood). The
[client decoder](src/Protocol.ts) checks the reply tag before returning a
success payload or a typed failure. The [worker limit](src/Frame.ts) bounds
concurrent calls per runtime. Cancelling a wait can leave an admitted
call running. It can finish and publish shared work before the worker exits.
The worker's caller holds a [shared lock](src/Generation.ts) through that
exit, so a build cannot replace the active generation underneath the call.

If a build stops between module replacements, the next managed reader
checks the active header, library and both modules against the saved
digests and refuses an incomplete set. Run `mise run isomer:bindings` to
repair it. A managed engine launch also verifies the resolved executable
under the shared lock. Restart long-lived clients after interface changes
because loaded modules can remain resident. A standalone installation
with a fixed
`.build/current` directory has no writer and needs no build lock.

For rule evaluation, omit `root` to start fresh. Pass the canonical path
of a private directory to share results. Blood starts a local
[coordinator](src/coordinator.blood) on demand and communicates over a
Unix socket. Requests with untracked inputs run locally. The engine
digest identifies which records are eligible. A reply from another
engine triggers fresh local evaluation. Rule evaluation and binding
generation share the [relational MVCC owner](src/owner.blood).

### Trace a rule request

Ask whether input 0 is missing. Rule 0 checks for presence and rule 1
negates its answer. The goal selects rule 1. This example supplies
the observation directly, so it needs no file on disk.

```sh
bun packages/isomer/src/Bin.ts --stdin <<'JSON'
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
printf '%s' "$request" | bun packages/isomer/src/Bin.ts --stdin --state "$state"
printf '%s' "$request" | bun packages/isomer/src/Bin.ts --stdin --state "$state"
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

## Durable owner and shared reuse

The production owner owns durable build requests, the shared-reuse
boundary defines the canonical value and trace contract, and the platform
descriptors identify the supported host platforms.

### Production owner

The production owner in [owner.blood](src/owner.blood) owns one
relational MVCC store per private root at `store/owner.db`. The
[coordinator](src/coordinator.blood) routes frames whose body starts
with the `@owner` prefix (including its trailing space) to the owner
while rule requests keep their JSON framing
and cohort sharing. The owner request protocol is `Submit`, `Renew`,
`Finish`, `Cancel`, `Deliver`, `Resume` and `Status`; each
request ID is an idempotency key bound to its payload digest, and a
mismatched payload on replay is rejected. The owner holds a live owner
epoch and one persistent `CheckpointGate`, reserving space before `BEGIN`
and releasing it after `COMMIT` or `ROLLBACK`. It fences destination
claims and cancellation against completion, and releases the destination
claim when delivery is confirmed. The database is seeded in a private
staging directory and published with one rename; recovery opens only the
published pair. The format version is `OWNER_FORMAT = 1` in the `format`
table, with normalized BCNF tables (`request`, `evaluation`,
`evaluation_manifest_entry`, `evaluation_trace`, `rule_snapshot`,
`rule_definition`, `rule_record`) queried through typed multi-column FFI
parameters (`isomer_mvcc_exec_params` / `isomer_mvcc_query` in
[mvcc.rs](src/mvcc.rs) and [mvcc_sql.blood](src/mvcc_sql.blood)).

[main.blood](src/main.blood) exposes the engine verbs: `serve-idle` runs
the coordinator with an idle timeout, which the packaged engine starts on
demand when a client finds no owner; `owner-request ROOT JSON` sends one
`@owner` frame through that coordinator startup and election path; and
`sealed-exec ROOT` runs a Blood-owned `Sealed` action on macOS Seatbelt.
[Owner.integration.ts](src/Owner.integration.ts) covers automatic
startup, racing starters, destination conflict/release,
cancellation/completion fencing, replay/mismatch, idle `SIGKILL` restart
with a stale ticket and `Resume`, and legacy `isomer.db` refusal.
[owner_tests.blood](src/owner_tests.blood) covers busy-drain gate
latching, destination claim conflict/release, persistent `SharedCache`
reuse across restart with cross-evaluator sharing and early cutoff,
idempotent invalid transition records, stale `owner-staging` recovery,
future-format refusal, and relational rule-snapshot persistence across
restarts. Real `SIGKILL` creation and interrupted-redelivery barriers run
through production [owner.blood](src/owner.blood) and
[tree.blood](src/tree.blood) (`publish_tree`) via
[owner_crash_entry.blood](tests/owner_crash_entry.blood) in
[store_owner.rs](tests/store_owner.rs).

Production store cutover (`coordinator.blood`, `projection.blood`,
`artifact.blood`, and `work.blood` unified on `owner.blood` /
`store/owner.db`, `OWNER_FORMAT = 1`) is active, and Blood-owned `Sealed`
execution (`sealed.blood`, `isomer sealed-exec ROOT`) runs pinned tools
and staged input closures inside macOS Seatbelt (`isomer_seatbelt_run`)
with fail-closed output capture, executable/contained-symlink support,
and `owner.blood` reuse ([Sealed.integration.ts](src/Sealed.integration.ts)
and [SealedTargets.integration.ts](src/SealedTargets.integration.ts)).
`Sealed` execution currently runs only through macOS Seatbelt; on Linux,
qualification covers the `LinuxNamespaces` sandbox layer in
[sandbox.rs](src/sandbox.rs) (`pivot_root`, recursive `MS_RDONLY` bind
mounts, `PR_SET_NO_NEW_PRIVS` + capability drop, `close_range`,
`CLONE_NEWPID`, `CLONE_NEWNET`, `CLONE_NEWIPC`) on Linux 7.2.12 aarch64
for its 7 enforced controls. Unmet `RequiredTool` stays `Unavailable`
(no ambient `PATH` fallback). The self-build driver in
[bootstrap.blood](src/bootstrap.blood) is a declared host-execution
exception (runs `cargo` and `blood` directly via `Process.run_status` to
bootstrap the engine before the engine exists). Live `$HOME` switchover
and live `hk` replacement remain held for approval.

### Glossary of recurring terms

- **Input closure (`Sealed` / `Open`):** Whether Isomer stages and
  enforces every read of a run (`Sealed`, reusable) or lets a tool read
  outside the key (`Open`, always run).
- **Owner:** Always qualify — _store owner_ (`owner.blood` /
  `store/owner.db`), _build owner_ (the process holding `coordinator.lock`),
  or _owning package_ (the workspace package that declares a target).
- **Fresh:** Always qualify — _fresh evaluation_ (independent recomputation
  from scratch), `--fresh` CLI flag (force rebuild), or _Cargo up-to-date_
  (native driver reported no rebuild).
- **Generation:** Always qualify — _binding generation_ (`Bindings.ts`),
  _saved slot_ (`.build/generations/`), _owner epoch_ (`OwnerState.epoch`),
  or _activation generation_ (`Activation.ts`).

### Shared reuse boundary

The canonical shared reuse core in [value.blood](src/value.blood) defines
the versioned `NodeKey`, tagged `Value`, ordered `Trace` and
`SharedCache`, exercised by [value_tests.blood](src/value_tests.blood).
The production owner persists this cache in `store/owner.db`'s normalized
`evaluation`, `evaluation_manifest_entry` and `evaluation_trace` tables
(`OWNER_FORMAT = 1`), used by [sealed.blood](src/sealed.blood) and
verified across restart in [owner_tests.blood](src/owner_tests.blood).
Wiring `SharedCache` into the live
[evaluate.blood](src/evaluate.blood) / [tree.blood](src/tree.blood)
paths remains open before cutover.

`validate_trace` takes the authorities its caller accepts. It refuses a
record whose trace names any other authority before it asks the oracle a
single question. A child observation must ask for the key it names.

`Sealed` execution accepts three authorities: `sealed-admission` for the
pinned tool, `staged-closure` for inputs verified in the object store, and
`owner-store` for child results. Before a hit or a run, the executor reads
each declared child back from the owner store and returns `Unavailable`
when the child is absent or has another value. A request that declares
any other observation is `Unavailable`: the executor has no oracle for an
environment variable, lookup or tool choice, and an unchecked answer must
not decide reuse. A stored result is reused only when `validate_trace`
accepts it against the request's expected trace.

The [lock check](src/lock.blood) and its [TypeScript twin](src/Lock.ts)
reject a pin for a target outside `supported_targets`, and a `Resolved` or
`Realized` pin whose requirement resolves to an `Unsupported` pin. The
exact target wins over the `Portable` fallback even when it is
`Unsupported`. `pin_node_key_input` covers one pin, so key a consumer with
`pin_closure_key_input`, which covers every pin in its `requires` closure.

The `SharedReuse` namespace in [Reuse.lean](src/Reuse.lean) proves
`sharedSoundnessRule`, `sharedSoundnessTransform`, `crossEvaluatorReuse`,
`equalOutputEarlyCutoff` and `policyMismatchRefusesReuse` with 0 `sorry`
and only Lean's standard axioms. Those theorems assume the cache
invariant for one environment. `reachable_sound` discharges it: every
cache the evaluators build from the empty cache, across any sequence of
environments, policies and authorities, satisfies the invariant in every
coherent environment. `reachableSoundnessRule` and
`reachableSoundnessTransform` restate soundness with no assumption about
the cache beyond how it was built. The development also includes
supporting lemmas for cache lookup and insertion, trace validity and
authority checking. [Lock.lean](src/Lock.lean) models pin state
(`TargetState`), canonical lock encoding uniqueness (`canonical_unique`),
demanded-closure node keys with slot and provider-provenance
non-interference (`select_noninterference`, `provider_irrelevant`), target
allowlisting, cross-lock agreement (`pinsAgree`), and `checkLock` /
`checkLockTargets` soundness (`check_sound`, `checkLockTargets_allowed`), so
the `Unsupported` and canonicalization rules are checked both in Lean and
by tests.

### Platform descriptors

[Platform.ts](src/Platform.ts) describes the supported host platforms
(`MacOSARM64`, `LinuxARM64`, `LinuxX86_64`), shared library names, Rust
targets, linker flags, Darwin-only capabilities and the advisory lock
strategy (`O_SHLOCK`/`O_EXLOCK` on Darwin, `flock(2)` on Linux). It is
wired into [Generation.ts](src/Generation.ts),
[Bindings.ts](src/Bindings.ts), [Build.ts](src/Build.ts) and
[IsomerTiming.ts](../../apps/cli-universe/src/IsomerTiming.ts).
[FileLock.ts](src/FileLock.ts) implements both strategies for pre-bootstrap
build ownership; the Linux path
loads `flock(2)` from host libc, fails closed if it cannot, and is not yet
executed on native Linux. The [platform tests](src/Platform.test.ts) have
10 tests, and native Linux `flock(2)` qualification belongs to the parallel
M5a hardware track.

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
   A stored record is only a candidate. One that names a goal twice or
   names a goal outside its own rules offers no hits. The request runs
   cold and its result replaces the record.

The [candidate algebra](../../docs/isomer-algebra.md) explores extending
dynamic demand to other computations. Today's artifact evaluator walks a
static plan. Its within-attempt transform sharing and job replay have
different eligibility checks from incremental rule evaluation.

The [executable specification](src/Reuse.lean) proves two claims about
finite trees of flags, presence checks, negations and selections.
`fromScratch` equates the answer and ordered evidence with a separate
fresh walk. `nextRevision` establishes the local validity needed to reuse
that result again. A previous entry need only agree with the Boolean
interpretation of its own evidence. The lookup compares the rule and
current arguments before returning its saved answer. It never follows an
old branch to decide what to read. A hit still records the new children.

The model takes one coherent revision per walk and assumes successful
tracked reads on the finite tree fragment (no DAG sharing). It excludes
cycles, failures, cancellation, budgets, untracked inputs and persistence.
It keys by rule structure, whereas [Blood](https://blood-lang.org) looks up
a goal index, memoizes each goal once per request, and checks the local
rule. Equal subtrees at distinct indices can therefore have different hit
counts. This is a model theorem for the tree fragment; proving that
[the implementation](src/reuse.blood) refines it for shared DAGs remains
open.

The [coordinator test](src/Coordinator.integration.ts) takes eight revisions
from the specification. It compares the ordered goal numbers and answers
of [fresh evaluation](src/evaluate.blood) with the model, then compares
the complete incremental result with fresh evaluation and its hit count
with the model. Switching to an equally present file preserves only the
negation. Changing that file's bytes preserves presence for its parent.
Removing it changes the answer. The test repeats the request, switches
back, edits the unused file and selects it again. Hits count validated
goals (each demanded goal is evaluated at most once per request). They do
not measure avoided traversal or compiler jobs.

The model checks 405 schedules with at most one revision transition
(two files, three possible values each, two revisions, five cut points)
and enumerates 16 schedules that allow repeated switches. Four pass both
read comparisons and two of those return a pair that never existed. It also checks
108 switch-and-edit examples. The [native tests](src/reuse_tests.blood)
compare the concrete evidence and exercise a shared condition that
becomes a demanded cycle. [Artifact tests](src/artifact_tests.blood)
vary distinct paths with initially identical bytes and charge repeated
objects against independent visit and byte limits.

## Repository declarations, checks and device composition

These modules describe repository consumers, checks and shared transfers,
and verify device activation only in disposable destinations. None replaces
a live authority without approval.

### Repository project manifests

All 27 `packages/*/Isomer.ts` manifests plus
[apps/cli-universe/Isomer.ts](../../apps/cli-universe/Isomer.ts) declare
the repository's named goals. Each is loaded through the confined
[manifest reader](src/Manifest.ts) with bounded imports and no arbitrary
host code, and each plan is pure data. The core consumer manifests include:

| Manifest                                    | Declared goals                                                                                                                                                                                                                          |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [isomer](Isomer.ts)                         | `build`, `bindings` (Bootstrap targets)                                                                                                                                                                                                 |
| [oxlint-effect](../oxlint-effect/Isomer.ts) | `addon`, `cargoManifest`, `declarations`, `loader`, `nativeSource`, `packageManifest`, `wrapper`                                                                                                                                        |
| [meerkat](../meerkat/Isomer.ts)             | `appBundleInputs`, `appExecutable`, `cli`, `daemonExecutable`, `kitLibrary`, `license`, `manifestMetadata`, `networkFilterExtension`, `networkFilterInputs`, `networkFilterTests`, `runtimeBindings`, `runtimeInputs`, `runtimeLibrary` |
| [macos-tcc](../macos-tcc/Isomer.ts)         | `cli`, `manifest`, `policySchema`, `resolved`, `sources`                                                                                                                                                                                |
| [openapi-blood](../openapi-blood/Isomer.ts) | `compiler`, `generator`, `manifest`, `packageJson`, `sources`                                                                                                                                                                           |
| [antfly](../antfly/Isomer.ts)               | `contractTest`, `manifest`, `modules`, `packageJson`                                                                                                                                                                                    |

[UniverseManifests.integration.ts](src/UniverseManifests.integration.ts)
discovers exactly those six package directories, loads each named goal
twice with identical digest and evidence, and checks deterministic
planning for its listed goals.
[meerkat/Isomer.integration.ts](../meerkat/src/Isomer.integration.ts)
checks all 13 exported Meerkat goals, SwiftPM selectors, source admission,
generated handles and inspection evidence. Native toolchains stay
authoritative for compilation: [SwiftPM](https://www.swift.org/documentation/package-manager/)
for Swift packages, Cargo and `napi` for Rust addons,
[Blood](https://blood-lang.org) for Blood packages, and Meerkat's bundler
for app archives. A manifest declares a goal closure; it does not delegate
native execution.

### Repository check catalog

[Checks.ts](src/Checks.ts) models repository gates as a Schema-validated
catalog of 21 `CheckId` values with tool names and input globs
conformance-checked against [`.config/hk.pkl`](../../.config/hk.pkl) step
names. `selectChecks` maps changed files to required checks; unknown files
and global configuration names widen to every check. A check is omitted only
with verified passing `CheckEvidence` matching its check id, content-derived
`inputDigest`, `toolDigest` and `policyDigest` (never path-only hashes);
missing, stale, malformed or foreign evidence selects the affected check.
`reconcileWithFullGate` computes a reuse scorecard and fails closed with
`MissedRequiredCheck` or `WrongSkip`. [Checks.test.ts](src/Checks.test.ts)
has 9 tests for the catalog, selection, evidence injection and
reconciliation. Replacing the live `hk` checks waits for approval.

### Shared workers and transfers

[Remote.ts](src/Remote.ts) holds pure scheduling, transfer and scorecard
rules. `selectWorker` picks the lowest `hostId` among reachable workers
with matching platform, toolchain and policy digests, or returns
`local-fallback`. `deduplicateCohort` groups requests by `keyDigest` and
coalesces a group only when owner epoch, platform, toolchain and policy
all match; otherwise it marks the group ineligible and runs every member.
`verifyTransfer` validates schema, key digest, owner epoch, payload
length and SHA-256 digest before returning bytes.
`compareLocalVsShared` evaluates paired timings through
[Scorecard.ts](src/Scorecard.ts), including transport.
[Remote.test.ts](src/Remote.test.ts) has 9 tests for worker selection,
cohorts, transfer failures and scorecard comparison. Live cross-host
daemon scheduling remains open.

### Disposable activation and composition

[Activation.ts](src/Activation.ts) with
[ActivationStore.ts](src/ActivationStore.ts),
[ActivationGeneration.ts](src/ActivationGeneration.ts),
[ActivationApply.ts](src/ActivationApply.ts) and
[ActivationRecovery.ts](src/ActivationRecovery.ts) activates immutable
generations in a disposable root. Bytes live under `store/sha256-*`,
generations stage a manifest under `generations/`, destinations link
through `current/files/`, and `receipt.json` records the active and pinned
generations. `activate` installs or upgrades, repeats an identical
generation with `mutatedCount: 0`, preserves unmanaged paths, and refuses
unmanaged or modified destinations with `DriftRefused` without mutating
them. `rollback` verifies the target generation and its objects;
`recover` removes staging and temporary leftovers and restores a missing
`current` link; `collectGarbage` removes only unreferenced `sha256-*`
objects while retaining active and pinned generations.
[Activation.integration.ts](src/Activation.integration.ts) has 4 tests in
disposable temporary roots. No live `$HOME` path is modified.

[Composition.ts](src/Composition.ts), with
[CompositionConfig.ts](src/CompositionConfig.ts) and
[CompositionPlan.ts](src/CompositionPlan.ts), reads a device's
`mise-config/config.toml` and `conf.d/*` symlinks, composes dotfiles, tools
and variables deterministically, rejects dotfile, tool and variable
collisions, and emits a digest-pinned `DevicePlan`. `materializeDevicePlan`
activates the plan's dotfiles through `Activation.ts`. It propagates
executable bits, confines package-relative sources, and fails closed by
default on unsupported mise dotfile modes (external `~/` sources,
`mode = "template"`, `merge = true`) — or reports them explicitly under
`skipUnsupported` — rather than fabricating placeholder content.
[Composition.integration.ts](src/Composition.integration.ts) has 5
person-neutral fixture tests for deterministic composition under reversed
discovery order, idempotent materialization with executable-bit propagation,
unmanaged-file preservation and drift refusal, colliding dotfile rejection,
fail-closed/reported unsupported dotfile modes, and package-escape refusal.
[IsomerComposition.integration.ts](../../apps/cli-universe/src/IsomerComposition.integration.ts)
has 3 real-device tests in `apps/cli-universe` for repository device
composition, `conf.d` link matching, reversed discovery and disposable
materialization. Live mise parity for templates and merge, and live `$HOME`
switchover, remain open.

[Cli.ts](src/Cli.ts) exposes a single root command (`isomer [name]`) that
evaluates or inspects a named `Declaration` (or reads a bounded JSON frame
from stdin with `--stdin` / `-S`). Library modules (`Checks`, `Composition`,
`Activation`, `Sandbox`, `SwiftDiscovery`) remain exported
directly from `@universe/isomer` rather than mounted as top-level CLI
subcommands.

## Check a change

Run the [verification tasks](../../mise.toml) from the repository root
after [setup](../../README.md#development-setup).

### Bindings and native products

`mise run isomer:integration` compares direct generation with the tracked
files and exercises the [library](src/Native.integration.ts),
[planner](src/Goals.integration.ts) and
[coordinator](src/Coordinator.integration.ts).

The [boundary checks](src/Boundary.test.ts) compare the allowed imports,
public constructors and instruction variants with the source and generated
interface. The [adapter tests](src/Adapter.integration.ts) check that a
native recipe exposes its inputs and still fails admission. See the
[field survey](src/Domain.integration.ts) for a separate domain. Its
catalog depends on a station name and notes. The test compares edits
against independent fresh evaluations. A comment edit to a helper
changes the revision but preserves the catalog because no consumer
reads the helper as data. The [domain audit](../../docs/isomer-domains.md)
explains when a recipe needs new engine support.

The [binding tests](src/Bindings.integration.ts) require both generators
to run with an empty store, neither on an unchanged repeat and only the
affected one after an edit. With a valid starting library and bindings,
two [concurrent CLI clients](src/Generation.integration.ts) must share one
cold execution per module. The same suite checks substituted executables,
linked files, invalid receipts and recovery after restarting the CLI.

`mise run isomer:qualify` runs an [independent rebuild](src/Build.integration.ts).
It removes native and generator receipts, then races two clients. They
must share one Cargo invocation. Both must reuse the native products
when the active receipt still verifies them. Changing one caller's
environment requires separate validation. Removing one
crate's receipt must rebuild just that crate. An unconfirmed attempt
must invalidate both crates, all import proofs and the Blood products.
The test also checks individual repairs against active bytes and uses
hard links to detect replacement of an output that should have survived.
It invalidates each saved proof separately, removing the candidate
receipt and starting from an empty compiler database each time. Only
the group without proof may recompile.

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

The checkpoint cases start below a four-unit threshold and enumerate
two writer orders, all starting offsets and zero to three encoded units
per writer. Zero means abort. Admission closes at the threshold, with
room reserved for outstanding commits. A pinned reader can exhaust the
drain deadline. A busy, partial or inconsistent checkpoint cannot reopen
admission. The model assumes a bound on encoded transaction size.
It does not establish that bound for [the store](../../docs/isomer-store.md)
or measure physical disk usage.

The destination check separates the logical destination from the row
that guards it. Under snapshot isolation, two writers that both observe
absence can commit disjoint rows. The check covers both winner orders
and rejects per-attempt guards for a shared destination. Run
`cargo test --locked -p isomer-turso --test store_owner` for the
[process and database checks](tests/store_owner.rs). The test uses a
private fixture alongside the [production owner](src/owner.blood) `SIGKILL`
tests. On `turso_core` 0.9.0-pre.10, `TRUNCATING` is in
the un-ignored `BARRIERS` matrix, so the regular suite covers the
[checkpoint regression](../../docs/isomer.md#storage-and-worker-experiments)
for the fixture.

After the native self-build, run the production owner `SIGKILL` tests in
[store_owner.rs](tests/store_owner.rs) (`production_owner_survives_owner_loss`,
`production_owner_recovers_build_lifecycle_across_sigkill`,
`production_owner_rejects_future_format_and_backup_restore`, and
`production_owner_real_sigkill_crash_barriers`, all wired into
`mise run isomer:integration`). Creation barriers (`SeedPreCommit`,
`SeedSynced`, `Published`, `RootSynced`) and interrupted redelivery
barriers (`Invalidate`, `FileWritten`, `Staged`, `Rename`, `Complete`)
deliver real `SIGKILL` inside production [owner.blood](src/owner.blood)
and [tree.blood](src/tree.blood) (`publish_tree`) via the test-only
[owner_crash_entry.blood](tests/owner_crash_entry.blood), then recover
with the real production binary; the Rust unit suite in
[store_owner.rs](tests/store_owner.rs) exercises two-writer
`BEGIN CONCURRENT` MVCC crash schedules directly.

The compiler history check enumerates 96 combinations of retained
directories, requested revision, inventory completeness and interruption.
It allows an interrupted writer or an incomplete inventory to hide
any prior revision. A retained directory must be safe under every such
answer. The check assumes deterministic cold compilation and stable
inputs. The [native comparison](../../docs/isomer.md#pinned-realization-and-compiler-controls)
exercises actual compiler history separately.

The toolchain model follows two readers across upgrades of built-in
headers and validation policy. It checks the contents retained by each
reader, admission of matching results and reclamation after release.
The 1,024 combinations assume distinct reader IDs, honest authorization
and integrity evidence, fixed other inputs and one release order. The
model cannot establish that an installed toolchain is immutable.

The binding check lets each of two requests use the pipe, succeed
locally or fail locally. The nine combinations require zero, one or two
indexed replies and an end marker. A local failure always prevents
acceptance. For each combination it checks all 781 streams of up to
four events drawn from three indices, rejection and end, with both exit
outcomes. The [process tests](src/Projection.integration.ts) exercise
byte limits, failure ordering, framing and interruption separately.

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

The [bootstrap](src/bootstrap.blood) model checks 6,000 combinations.
The candidate and each saved generation independently have ten possible
states. They can supply neither group, or one or both groups from one
of three revisions. Each combination has three requests and two reuse
settings. A saved group represents a proof that verifies either the
existing candidate or the copied files. The model
compares products and compiler invocation counts with a fresh result
and the independently counted misses. Separate cases check a revert,
an unchanged request, eviction and mismatched copies. This assumes
distinct deterministic products, honest verification and fixed remaining
inputs. It does not simulate filesystem operations or crashes during copying.

The [Swift link comparison](src/SwiftLink.integration.ts) tests the
driver assumption in the model. With a fixed caller, interface, archive
size and timestamp, the model assumes a change of search directory triggers
a link. Across nine pairs of revisions, verified directories give the
fresh answer on edit and revert. A fixed directory gives a stale answer
on every change in this model. Actual driver behavior requires a fresh
comparison for each toolchain.

After building the archive, run the [macOS sandbox probe](src/seatbelt_tests.blood)
and [storage experiment](src/artifact_tests.blood) in disposable directories
with the following command. Set `EMPTY_DB_DIR` to a new empty directory for
this invocation. Remove that directory after the tests.

```sh
BLOOD_NO_VERDICT_CACHE=1 blood --db "${EMPTY_DB_DIR:?}" \
  test isomer bloodeffect --engine native
```

After changing a native calling convention, both ARM64 Macs crashed in
three tests using retained compiler state. Disabling the verdict cache
alone reproduced the crashes. Changing just the compiler database passed
all 51 tests on that revision. Use distinct native symbols for incompatible
signatures and keep compiler state partitioned by full inputs. The exact
compiler invalidation defect remains open.

To add an isolated worker, implement the [sandbox service](src/sandbox.blood)
as a Blood layer alongside the [transform worker](src/transform.blood). The [contract tests](src/sandbox_tests.blood) swap two
synthetic layers under the same caller. Review the
[backend contract](../../docs/isomer-design.md#replacing-a-sandbox-backend)
before running real actions and the [storage design](../../docs/isomer-design.md#durable-artifacts-and-execution)
for the recovery guarantees a worker would need.
