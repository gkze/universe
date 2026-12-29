# Isomer evaluation and reuse

Ask [Isomer](../packages/isomer) for a value. For fixed semantics and the
same observed world, a reused evaluation must agree with a fresh one.
It must return the same value or error and account for the dependencies
actually demanded. A scheduling decision cannot authorize reuse. A cache
hit cannot authorize a machine change.

**Checkpoint after [step 2](isomer.md#target-ladder).** The
[Effect](https://effect.website) [examples](../packages/isomer/src/Goals.integration.ts)
reach the [Blood](https://blood-lang.org) [planner](../packages/isomer/src/plan.blood)
through the [generated service](../packages/isomer/src/Native.ts).
Planning checks a declaration and computes identities of closed literal
trees. It never reads the proposed source paths, spawns the proposed tool,
creates a bundle or activates a device. The execution and publication
requirements below govern future adapters. No general executor qualifies yet.

Both clients reach the same planner. Inspection returns steps. Explicit
realization admits a bounded subset of goals to a local journal. The
[standalone transform](../packages/isomer/README.md#run-a-transform)
shows where the owner can invoke a tool.

```mermaid
flowchart TD
  accTitle: Two ways to reach the Isomer planner
  accDescr: Inspection stops at the plan. Realization pins inputs for replay.
  client["Bun client"] -->|Typed goal| worker["Worker and native library"]
  text["Text or transform intent"] --> js["Embedded Effect program"]
  js -->|GoalV1| check["Check proposal against input"]
  worker --> planner["Blood planner"]
  check --> planner
  planner -->|Inspect| inspect["Return steps"]
  planner -->|Realize| journal["Pin inputs and admit work"]
  journal --> run["Compute and verify artifact"]
  run --> receipt["Return receipt"]
  planner -->|Text command| store["Store or verify file and trace"]
  store --> output["Print plan"]
```

Try the [text command](../packages/isomer/README.md#run-the-standalone-text-goal)
and the [app plan](../packages/isomer/README.md#plan-a-computation) side by
side. The former knows every byte of its input. The latter knows the name
of a resource file and has yet to read it.

## Separate the decisions

[Mokhov, Mitchell and Peyton Jones, *Build systems à la carte: Theory and practice*](https://doi.org/10.1017/S0956796820000088)
separate the scheduler from the rebuilder (sections 4–6). Their distinction
between knowing the dependencies up front and discovering them from values
also matters here. A compiler and its source can be requested together.
The imports of a generated source are unknown until the generator returns.

1. **Describe the value.** The [client](../packages/isomer/src/Client.ts)
   evaluates a goal. [Declarations](../packages/isomer/src/Goals.ts) compose
   typed values without executing user code inside a reusable action.
   Keep `install`, `update`, `test` and `deploy` out of the evaluator.
   Each is a choice of goal, environment and authorized effects.
2. **Discover and schedule.** Request independent children together.
   Suspend at a value-dependent read, resume with the value and record
   that edge. Retain read order across branches. Detect cycles on demanded
   paths. Join identical admitted work under one owner. A cancelled waiter
   releases its demand without invalidating other waiters. The current
   [coordinator](../packages/isomer/src/coordinator.blood) covers a bounded
   local workload. Extending that ownership across workers needs fencing.
3. **Decide whether to rebuild.** A verifying trace checks an existing
   output against the consumed values and the rule that produced it.
   A constructive trace also identifies a result the store can restore.
   Keep both choices independent of scheduling. Prefer direct edges over
   flattening every transitive input into the parent key. If a child changes
   inputs but returns the same consumed projection, replace its trace and
   stop propagation there. Check a history of candidates for reverts only
   within retention and trust limits.
4. **Execute and publish.** Blood owns resolution, graph work, storage,
   isolation and I/O. Only a qualified worker may attest to its execution.
   [Turso](https://turso.tech) can commit the result pointer, evidence and
   ownership transition together after durable artifacts exist. A crash
   before commit may leave unreachable bytes. A reader must see either
   the prior complete record or the complete replacement. Missing or
   corrupt referenced bytes invalidate the candidate.
5. **Realize a destination.** Verify the requested state against the live
   destination. Apply only authorized changes. Confirm postconditions and
   reconcile an interrupted attempt before retrying. A prior receipt
   describes a past event. It cannot prove the current state of a device.

**Correctness and minimality are separate claims.** A rebuild of everything
may be correct but wasteful. Reusing a result across a changed branch may
save time but hide a new dependency. Report the [scorecard](isomer.md#scorecard-for-every-step)
against independent fresh executions, including no-op, mutation, revert,
shared demand, clean checkout and recovery cases. Record local validation,
artifact restoration and joining in-flight work separately.

## What to borrow and what to test

These are design decisions from primary sources. None of these systems
becomes a runtime dependency. Revisit each decision when its workload
reaches the [target ladder](isomer.md#target-ladder).

| Source and mechanism | Isomer decision | Counterexample to keep |
| --- | --- | --- |
| [Bazel platforms](https://bazel.build/concepts/platforms), [Skyframe](https://bazel.build/reference/skyframe) and [sandbox limits](https://bazel.build/docs/sandboxing) | Separate client, worker and target. Route every semantic read through tracked dependencies. Require evidence beyond a private working directory. | An absolute host path changes a result with identical declared inputs. |
| [Pants inference](https://www.pantsbuild.org/dev/docs/introduction/how-does-pants-work) and [process digests](https://www.pantsbuild.org/2.33/docs/writing-plugins/the-rules-api/processes) | Infer likely owners and construct a minimal input tree. Resolve ambiguous imports with the native toolchain or widen the unit. | A new module shadows an existing import without editing its consumer. |
| [Buck2 dynamic dependencies](https://buck2.build/docs/rule_authors/dynamic_dependencies/) | Let the contents of a declared discovery artifact select later work. Preserve output types while dependencies are unresolved. | A generated manifest switches dependencies without changing the final bytes. |
| [Nix store objects](https://nix.dev/manual/nix/stable/store/store-object) | Retain references separately from a tree's contents. Verify the runtime closure before transfer, materialization and collection. | A copied executable loses a referenced library after collection. |
| [Tangram commands and checkout](https://github.com/tangramdotdev/tangram) | Keep command evaluation, immutable results and local checkout distinct. Retain typed declarations, with no second build runtime. | A deleted destination requires restoration although the computation is reusable. |
| [Brioche recipes](https://brioche.dev/docs/core-concepts/recipes/) and [artifacts](https://brioche.dev/docs/core-concepts/artifacts/) | Compose files and trees directly alongside process outputs. Identity of literal content is independent of the producing machine. | Empty file and empty tree collide, or map insertion order changes a tree identity. |
| [Please caching](https://please.build/cache.html) | Measure reuse of intact local outputs separately from retrieving a cached successful result. | Disabling a remote cache still leaves warm local products in a supposed clean control. |
| [Shake](https://shakebuild.com/) and [rustc incremental queries](https://rustc-dev-guide.rust-lang.org/queries/incremental-compilation-in-detail.html) | Discover dependencies during evaluation. Stop validating an obsolete branch after its selector changes. | A removed dependency fails even though the new branch never requests it. |
| [GNU Make prerequisites](https://www.gnu.org/s/make/manual/make.pdf#page=36) and [Ninja depfiles](https://ninja-build.org/manual.html) | Distinguish ordering from value dependencies. Treat emitted positive reads as partial evidence until lookup misses are covered. | A clean consumer runs before its generated header, or a newly present header changes search order. |
| [Cargo build scripts](https://doc.rust-lang.org/cargo/reference/build-scripts.html), [CMake toolchains](https://cmake.org/cmake/help/latest/manual/cmake-toolchains.7.html) and [SwiftPM manifests](https://docs.swift.org/package-manager/PackageDescription/PackageDescription.html) | Native tools own product membership and resolution. Track configuration, build tools, target libraries and SDKs separately. | A build script runs on the worker but selects target-specific sources. |
| [Gradle build cache](https://docs.gradle.org/current/userguide/build_cache_concepts.html) | Require repeatable outputs and test relocatability separately from isolation. | Different build roots leak into binaries. Repeated icon compilation changes bytes on the same host. |
| [Remote Execution API](https://github.com/bazelbuild/remote-apis/blob/main/build/bazel/remote/execution/v2/remote_execution.proto) | Separate action lookup from content storage. Consider a transport adapter only after local semantics qualify. | An action record survives eviction of a required blob. |

## Artifact identity and execution

The [planner](../packages/isomer/src/plan.blood) accepts a bounded postorder
description. Each instruction consumes preceding values and produces one.
Each returned step points at its instruction by position and records its
direct child indices. These indices have no meaning across evaluations.
The shape is provisional until repeated real subgraphs justify a shared
reference format. [Admission](../packages/isomer/src/Declaration.ts) rejects
oversized expansions before flattening. The native frame limit also applies
to the reply, which includes the validated proposal.

The prototype hashes UTF-8 text with a file tag and NUL separator. A tree
hash covers a distinct tag, NUL and the compact JSON array of sorted
`name:child-digest` strings. Both use SHA-256. Names are nonempty ASCII
alphanumerics, dot, underscore or hyphen, at most 255 bytes per component.
Reject dot segments, empty segments and case aliases among siblings.
Treat the format as an in-memory experiment. Before durable storage,
define byte-preserving files, executable mode, links and target filesystem
rules. Reject unsupported topology. Verify the complete transitive closure
before staging a replacement beside a destination and switching it atomically.

| Requirement | Authority and reuse boundary |
| --- | --- |
| Pure | Closed literals and projections can use content identity under the same semantics. A tree with a pending child stays pending. |
| Observe | Revalidate source, tool, environment, directory membership and negative probes against the same snapshot. A denial or error cannot stand for absence. |
| Isolate | A declaration requests isolation. Require the independently verified execution evidence below before either publishing or sharing. |
| Reconcile | Materialization, signing and activation require destination authority and live verification. Never replay a cached success as a side effect. |

An action identity covers the semantics, ordered arguments, executable
and input trees, declared outputs, relevant environment, working directory,
toolchain, SDK or sysroot, execution and target platforms, and effective
capabilities. Keep trust scope and current authorization checks even when
all bytes match. The client machine matters only through observed inputs.
Worker selection is a separate predicate over available capabilities.

Start with **ARM64 macOS, ARM64 Linux and x86-64 Linux**. A platform family
alone cannot choose a binary. Resolve the ABI, libc, minimum OS, CPU features,
compiler, linker and SDK by evidence before execution. A prebuilt generator
must match the worker. A target executable has a different role even when
the two platforms coincide. A cross-build additionally requires an attested
toolchain for that pair. Running its tests requires a compatible runner.
No implicit emulation or native fallback. The [bootstrap](../packages/isomer/src/Build.ts)
still requires macOS. Linux plans exercise the contract only.

### Plan a generator for another platform

Suppose an ARM64 Linux worker will generate a client for x86-64 Linux.
Which version of the generator should you supply? The worker has to run
it, so the generator must be an ARM64 Linux executable.

In the [app example](../packages/isomer/README.md#plan-a-computation),
replace the import from `@universe/isomer/Goals` and the definitions of
`app` and `goal` with this [generator declaration](../packages/isomer/src/Goals.integration.ts).
Leave the rest of the command intact.

```ts
import { Files, action, plan } from "@universe/isomer/Goals";

const generator = action({
  executable: Files.tool("bin/openapi-blood", "LinuxArm64"),
  inputs: Files.tree({ "api.yaml": Files.source("spec/antfly.yaml") }),
  arguments: ["api.yaml", "antflysdk", "client"],
  output: "client",
});
const goal = plan(generator, { execution: "LinuxArm64", target: "LinuxX86_64" });
```

The last row requests an isolated action with two inputs, the tool and
the directory. The output remains `Pending`. To inspect a rejected plan,
change only the tool's platform to `LinuxX86_64` and replace the body
of the `inspect` callback with the expression below. `Effect.flip` lets
you print the typed error. Expect `InvalidRequest` before either path opens.

```ts
evaluate(goal).pipe(Effect.flip, Effect.flatMap(({ error }) => Console.log(error)))
```

## One executable per host

Ship one `isomer` executable for each supported host. It contains the
JavaScript engine, the bundled Effect program, Blood and embedded Turso.
Run offline from an empty state directory without installing a JavaScript
runtime, loading a separate Isomer library or starting a service. Keep the
writable database and immutable files outside the executable. Upgrading the
program must preserve them. Tools requested by a build remain explicit inputs.

The [Blood entry point](../packages/isomer/src/main.blood) now runs a
[closed text goal](../packages/isomer/README.md#run-the-standalone-text-goal)
and [journaled work](../packages/isomer/src/work.blood)
on ARM64 macOS. The [native link](../packages/isomer/package.blood)
includes [QuickJS](https://bellard.org/quickjs/) through [rquickjs](https://docs.rs/rquickjs/)
in the [Turso archive](../packages/isomer/src/turso.rs). The
[host](../packages/isomer/src/host.rs) embeds a build-time JavaScript
bundle. The engine stays replaceable behind a versioned proposal.
Keep the [empty-seed bootstrap](../packages/isomer/src/bootstrap.blood)
independent of the product. The current [Bun](https://bun.sh) client uses
[workers](../packages/isomer/src/Frame.ts) and a [dynamic library](../packages/isomer/src/Native.ts).
Those remain the reference implementation during qualification.

### Authority of the declaration program

Start with `declare(inputs) → goal`. Run a trusted, bundled Effect program
in a fresh context. It composes [goals](../packages/isomer/src/Goals.ts),
validates data and returns a bounded, versioned proposal or a typed error.
It needs no host I/O. For example, `Files.source(path)` describes a read.
Blood decides whether to allow it, performs it and records the observation.
Keep `evaluate(goal)` as the public interface. Blood supplies the store root
and authority and owns all durable transitions. Persist the normalized
request and its semantics version. Never persist a JavaScript closure,
promise or fiber.

If a later declaration needs a value to choose its next dependency, let
it return a typed request. Blood can validate and record that demand and
resume evaluation with an explicit value. Replay must validate the same
observations. Keep raw paths to private state, database handles and
publication operations out of the interface.

Effect types alone cannot enforce purity. Expose only bundled modules and
deterministic helpers. Provide no filesystem, environment, process, network
or native library access. Exclude ambient time, randomness and host locale
from decisions. Bound heap, stack, execution, pending jobs and frame sizes.
Refuse on a limit or an unsupported capability. A failure cannot publish.
Treat bundling, including any plugin, as a trusted build step.

Keep untrusted programs out of the database owner's process. Require a
separate [qualified worker](#qualification-before-accepting-a-worker)
before accepting them. A worker can run the same executable with restricted
authority. A JavaScript context alone cannot protect the owner from a
runtime fault. External build tools still need their own isolation.

For each new host, run the [closed text case](../packages/isomer/src/Standalone.integration.ts)
end to end. Compare the plan and errors
with the existing client. Publish the file and trace, exit, reopen and
verify the bytes. Reject a corrupt object. Repeat with only the executable
and an empty search path on each host. Exercise the actual Effect bundle,
including job scheduling, cancellation, UTF-8 and the
[declaration copy](../packages/isomer/src/Declaration.ts). A successful
JavaScript expression alone cannot qualify the host.

## Durable artifacts and execution

**Keep immutable bytes in a private filesystem store. Keep publication
and ownership in local Turso.** Follow the separation between the
[Bazel action cache and content store](https://bazel.build/remote/caching)
and retain [Nix-style runtime references](https://nix.dev/manual/nix/stable/store/store-object).
The owner alone writes both stores. Give workers read-only snapshots and
private staging areas, never the object directory or database.

The [text command](../packages/isomer/src/text.blood) requires no worker.
For a [transform](../packages/isomer/src/transform.blood), the owner
starts a second copy of the executable under a default-deny macOS
policy. The [owner](../packages/isomer/src/qualification.blood) checks the
reviewed policy digest and executable identity, then tests the same launch
configuration with known modules. The probe requires a denied host file,
an empty environment, a correct result and rejection of imports and loops.
The owner rechecks the durable ticket under the cancellation lock before
spawning the real worker. It sends only the module and input bytes. The
[Wasmi interpreter](../packages/isomer/src/worker.rs) refuses imports,
limits memory to 1 MiB and assigns two million units of fuel. Only the
parent stages output, checks the active attempt and updates the database.

```mermaid
flowchart TD
  accTitle: Ownership of transform artifacts and publication
  accDescr: Only the owner can commit references to verified objects.
  owner["Blood owner"] -->|Module and input bytes| worker["Isolated worker"]
  worker -->|Output bytes| owner
  owner -->|1. Verify and pin bytes| objects[("Immutable objects")]
  owner -->|2. Commit references| db[("Local Turso journal")]
```

| Data | Authority | What a restart can recover |
| --- | --- | --- |
| Raw bytes and versioned directory manifests | Content-addressed files | Objects that still match their digest and length |
| Action result, evidence references and profile | Turso transaction | The last complete candidate, subject to revalidation |
| Admitted request, replay policy, attempt number and state | Execution journal in the same transaction domain | Which work to reconsider and which attempt can still publish |
| Live process, open descriptors and waiters | Worker and coordinator | None of these survive by virtue of a stored result |

The first two alternatives were a database containing all bytes and
filesystem records alone. The [current store](../packages/isomer/src/store.blood)
accepts text values up to 16 MiB. Even the self-build archive exceeds that
bound. A database-only design would need a new binary or chunking interface.
Filesystem records alone would need a separate protocol to change the
result, evidence and ownership together. Keep small existing rule and
projection records where they are. This choice makes no performance claim.

### Storage and execution contract

Start with one exclusive Blood owner per private root and trust scope.
Schedule demanded work serially. Let the rebuilder validate candidates
independently of scheduling. These operations describe responsibilities
inside that owner. They require no network protocol or separate services.

| Operation | Required behavior |
| --- | --- |
| Admit and claim | Record the immutable request, profile and replay policy before acknowledging durable work. Bind a fresh attempt to this request and owner generation. |
| Lookup and verify | Find a candidate by action identity. Check producer trust, current authorization, observations and the entire artifact and evidence closure before reuse. |
| Put and get | Identify bytes by algorithm, digest and length. Verify writes and reads. An artifact adds kind, mode and references. Its identity excludes storage locations. |
| Execute or cancel | Run only admitted work with the required capabilities. The executor can return staged objects and evidence. Only the owner can retire an attempt or publish. |
| Publish | Pin verified durable objects first. In one transaction check ownership, commit the result and evidence references and finish the attempt. A rejected completion leaves the previous result intact. |
| Recover | Read the committed state after a lost reply. Fence old attempts before retrying eligible work. Reconcile external effects against live state. |

Add remote storage first as another source of bytes for a **known digest**.
Verify and retain a local copy before publication in the first implementation.
Before evicting the last local copy, require a durable retained replica and
a recovery path. Keep the live database local. A backup or blob replica
cannot claim work. Restoring an older journal requires a new owner generation.

A **substituter** proposes a result for an action. Admit its manifest
only under an explicit producer trust policy
and apply the same lookup checks. Defer result discovery, replication and
multi-owner coordination until a workload needs them. None changes the
goal or gives a remote writer publication rights.

### Publishing and restoring objects

1. Hash raw bytes with SHA-256 and retain the byte length. A file entry
   carries its executable bit separately. A directory manifest must commit
   to the format version, sorted names, entry kinds, modes and child
   references. Require canonical encoding and reject duplicate names,
   target aliases, unsupported modes, links and special files until their
   semantics qualify. Keep the planner's provisional hashes separate.
2. Stage under a private root on the same filesystem. Flush a new object
   and its directory before referencing it. Check an existing object
   before deduplication. Fail on corruption. A successful hash says
   nothing about who produced the bytes or whether they may be reused.
3. Under exclusive ownership, recheck the active attempt and authorization,
   verify the entire output, trace and runtime closure, then commit the
   result references and terminal state together. A crash before commit
   may leave unreachable objects. After commit a lost acknowledgement
   must not allow a second publication for that attempt.
4. On restore, validate current observations and the full closure again.
   Never return a partial hit. Copy or clone into private staging before
   activation so editing a destination cannot change an object. Pin
   active readers, writers and retained results during collection. Start
   with collection under the owner lock and defer concurrent collection.

### Recovering work

Today the [coordinator](../packages/isomer/src/coordinator.blood) groups
requests in memory and permits one client replay after connection loss.
The [rule evaluator](../packages/isomer/src/protocol.blood) and
[projection evaluator](../packages/isomer/src/projection.blood) store
completed values. The [standalone journal](../packages/isomer/src/work.blood)
persists admissions separately. Callers can list unfinished jobs and resume
them by ID with the same executable after the sources disappear. Cancellation
requires the exact generation and attempt. A materialization conflict
remains visible until the destination can be reconciled. There is no
background scheduler.

For recoverable execution, persist the authorized immutable request or a
verified reference before acknowledging admission. Enumerate unfinished
work after restart. Revalidate demand, authorization, profile and inputs.
Only replay eligible computations. Give a replacement a fresh monotonic
attempt number. Reject late replies and fence cancellation before signalling
the worker. Retain the last complete candidate while a replacement runs.
An action may run more than once. Only the current attempt may commit.
Reconcile external effects against live state before considering a retry.

Consider a crash while replacing result A with result B. A reader can
still use A if it passes validation. The presence of B's bytes alone
cannot tell the reader which result to use.

```mermaid
sequenceDiagram
  accTitle: Crash points when replacing a published result
  accDescr: The commit determines which result recovery can see.
  participant O as Owner
  participant F as Object store
  participant J as Journal
  O->>J: Claim attempt for B while retaining A
  O->>F: Stage and verify B and its trace
  Note over F,J: Crash here leaves A published
  O->>J: Commit B and finish the attempt together
  Note over F,J: Crash here leaves B published
  O->>J: Reopen and read committed references
  J-->>O: B is complete
  O->>F: Verify B and its trace before reuse
```

The [storage experiment](../packages/isomer/src/artifact_tests.blood)
uses one known action key, one binary file and one trace under a single
owner. It reopens the database for each transition. It bounds whole-object
reads at 64 MiB. The [model](../packages/isomer/src/evaluation.qnt) checks
stale and cancelled attempts and all subsets of the old and new objects.
See the [restart results](isomer.md#storage-and-worker-experiments).
The [tree implementation](../packages/isomer/src/tree.blood) extends this
to directory manifests and verifies each referenced object. Streaming I/O,
automatic recovery, concurrent collection and power-loss testing remain open.

## Replacing a sandbox backend

Provide a different layer for the internal [Blood service](../packages/isomer/src/sandbox.blood).
Keep the [Effect goal](../packages/isomer/src/Goals.ts) unchanged. For
example, a native generator running on ARM64 Linux could move from a
process sandbox to a Linux guest with the same execution platform, still
producing x86-64 Linux output. The guest needs its own qualification.
Switching to [WebAssembly](https://webassembly.org/) changes the program
format and requires a compatible artifact and a new request.

The [contract tests](../packages/isomer/src/sandbox_tests.blood) exercise
two fixture layers. The [standalone backend](../packages/isomer/src/transform.blood)
accepts only the closed transform described above. The owner first resolves
an `Isolate` step to a request. Its manifest reference
identifies an immutable description of the action inputs listed above.
The request also names the execution and target platforms, program format
and phase. Discovery and execution require the same controls. The ticket
adds the selected profile, a nonzero owner generation and a fresh, nonzero
attempt number. Reject a report from a previous owner even when its attempt
number matches. Keep both counters out of action identity.

```mermaid
sequenceDiagram
  accTitle: Proposed sandbox protocol for a single attempt
  accDescr: The owner revokes publication rights before cancelling work.
  participant O as Owner
  participant S as Sandbox backend
  O->>S: probe(request)
  S-->>O: Profile and controls
  alt Profile fails qualification
    O->>O: Refuse launch
  else Profile qualifies
    O->>S: run(ticket)
    alt Work finishes
      S-->>O: Ticket, controls and staged references
      O->>O: Check ownership, outputs and trace
    else Caller cancels the attempt
      O->>O: Revoke publication rights
      O->>S: cancel(ticket)
      S-->>O: Confirm cleanup
      O->>O: Discard late results
    end
  end
```

| Operation | Backend responsibility | Owner responsibility |
| --- | --- | --- |
| `probe(request)` | Report the current profile and available controls without starting the program. | Match the exact profile to independent qualification for this workload. Reject any missing control before launch. |
| `run(ticket)` | Recheck the profile at launch. Enforce the policy through descendant exit. Return the ticket, enforced controls and private output and trace references. | Reject a changed ticket, incomplete enforcement, missing evidence or failed cleanup. Verify the actual artifacts and dependencies before considering publication. |
| `cancel(ticket)` | Block a late start, stop descendants and clean up. Repeating cancellation must be safe. | Revoke publication rights first. Discard racing replies. A retry gets a fresh ticket. |

Keep backend flags, mount paths and process handles inside the layer. The
profile fingerprint covers the adapter build, worker image and effective
policy. Require fresh qualification when it changes. Partition reusable
results by profile until equivalence is established independently. A
failed probe or launch cannot trigger an unrestricted retry.

The fixtures use opaque strings for manifests, profile fingerprints and
staging references. They test matching and rejection. A real adapter
still needs verified content references, a trusted source of qualification,
live ownership checks and the [worker tests](#qualification-before-accepting-a-worker).
Returning a report grants no permission to publish.

## Qualification before accepting a worker

1. Start with read-only immutable inputs, pinned tools, a private writable
   output tree and no inherited environment or descriptors. Deny ambient
   home, filesystem, network, IPC, clock and entropy access or virtualize
   them through fixed declared inputs. Apply the same restrictions to
   descendants. An unsupported control disqualifies the worker for that
   action. A live fetch is a separate observation with verified content.
2. Run discovery under equivalent constraints. Capture file reads, failed
   lookups, directory listings, symlink resolution and environment probes.
   If a parser suggests a smaller unit, require native evidence for that
   cut. Restart discovery from a stable wider snapshot when incomplete.
   Refuse reuse when the broader boundary also lacks evidence.
3. Run a hostile fixture per worker profile. Vary home, locale, absolute
   paths, undeclared files and environment. Probe network, time, random
   sources, escaped writes and subprocesses. Require denial or the declared
   virtual result. Restore timestamps while changing bytes. Add an earlier
   search candidate. Delete a required output. Kill the owner before and
   after publication. Require zero contaminated hits and zero hidden writes.
4. Repeat on independent clean roots and compatible machines. Compare
   complete observable results, including modes, links and diagnostics.
   Keep [Meerkat](../packages/meerkat) icons compiled from source and
   release reproducibility blocked while catalogs or fallback icons differ.

The [Quint model](../packages/isomer/src/evaluation.qnt) checks the decision
given evidence. It varies all nine worker and target pairs, successful and
failed probes, action inputs and single missing obligations. The
[native cases](../packages/isomer/src/plan_tests.blood) challenge malformed
declarations and identity collisions. Neither test suite supplies the OS
controls in step 1. Qualify each backend independently before giving it
publication rights.
