# Isomer evaluation and reuse

Ask [Isomer](../packages/isomer) for a value. For fixed semantics and the
same observed world, a reused evaluation must agree with a fresh one.
It must return the same value or error and account for the dependencies
actually demanded. A scheduling decision cannot authorize reuse. A cache
hit cannot authorize a machine change.

The [candidate algebra](isomer-algebra.md) describes what a computation
can demand. Use the [domain audit](isomer-domains.md) to decide whether
a new obligation belongs in a recipe, the evaluator or a provider.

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

## Choose ownership independently

**If Isomer eventually assumes complete responsibility for this operation,
can it do so without invalidating the semantics of existing declarations?**
Apply this test separately to resolution, construction, execution, storage,
installation and supervision. Keep a verified foreign compiler usable
beside a source-built generator. Recurse through the compiler and its
dependencies to an explicit trusted seed when more control is required.
Record the provider, inputs, capabilities and remaining assumptions at
each boundary. Require [independent equivalence](isomer-incrementality.md#choose-ownership-per-dependency)
for the consuming operation. Version a semantic change and require the
consumer to select it explicitly.

Build libraries over the same graph and expose named exports through
[the named goal command](../packages/isomer/README.md#evaluate-a-named-goal).
Software construction, testing, environments, deployment and configuration
are the first consumers. Preserve the ability to use the same durable
computations for CI, editor queries and data workflows. Add a trusted
primitive only when an existing operation cannot express an obligation
such as fencing a stale writer. The following contracts guide future
providers. The [target ladder](isomer.md#target-ladder) records what runs.

### Packages and environments

A package is a parameterized computation with independently demandable
typed outputs. An importer can request headers without installing a CLI.
Keep five identities distinct. A request constrains the solution. Resolution
chooses a source, version and immutable content. Configuration binds
features, platforms and toolchains. An artifact identifies the actual
result. An installation selects a generation for a destination. Two builds
can produce equal artifacts and still have different provenance or require
different installation checks.

Keep separate bootstrap, build, development, test and runtime closures.
Native manifests, locks and resolvers own their ecosystems today. Compose
their answers alongside first-class Isomer packages. Independent resolution,
distribution and entirely source-built systems can replace these providers
one relationship at a time. Compare successful solutions, constraints,
conflicts, diagnostics and consumer results before transferring authority.

Compose immutable environments per action. For two packages requiring
different compilers, resolve both versions and bind each compiler and SDK
to its own action. Reverse discovery order and require identical selections.
Reject ambiguous paths in a combined environment unless an explicit rule
disambiguates them. Require unification only for a consumer that needs it
or an explicitly shared solve. Exercise an impossible shared solve before
accepting the provider. Preserve this composition through user, device
and operating system construction.

### Portable resolution

Reserve `Isomer.lock` for version-controlled resolutions of Isomer-owned
external inputs. Encode the same solution deterministically across hosts.
Include constraint context, source, selected version, content identity
and resolution semantics. Exclude machine paths, credentials, availability
and cache state. Keep native locks authoritative for delegated inputs.
[Turso](https://turso.tech) holds operational records. Deleting those records
must leave the meaning of a locked build unchanged.

Choose three independent policies for a request.

- **Resolution** can require existing pins, resolve missing entries while
  preserving valid pins, or explicitly refresh selected entries. Refuse
  incompatible constraints instead of silently widening a refresh.
- **Network** can be denied or granted for named sources. A locked request
  may fetch missing bytes under a grant and must verify their digest.
  An offline miss cannot select a different version.
- **Persistence** can check agreement, return an ephemeral proposal or
  authorize an atomic write. Only a goal with write authority can replace
  a lock, after checking its predecessor. Inspection never pins.

Replay from empty state and a second checkout. Test a missing offline
object, changed bytes under the same locator, a racing writer and an
interrupted refresh. Preserve the prior lock on failure. A pin selects
content. Retaining that content for offline use requires a separate root.

### Installation and live services

Qualify each package in three stages. First reconstruct the complete
artifact and runtime closure in an empty environment. Then activate an
atomic generation and recover from interruption on either side of the
switch. Finally exercise the consumer and verify live health. Inject a
broken upgrade and retain a usable previous generation. Check mutable
data compatibility before activation and again before rollback. Stop for
an explicit recovery plan if an irreversible migration prevents rollback.
Use the same observed-state checks for a single device and for distributed
infrastructure reconciliation.

An immutable service definition can be shared even when live instances
must be isolated. Try scoped [Effect](https://effect.website) resources
and the [Blood](https://blood-lang.org) owner first. Grant a lease only
after readiness. Share only compatible definitions, authority and isolation
domains. Cancel one of two clients and require uninterrupted service to the
other. Release the last lease and verify cleanup. Kill the owner during
startup and teardown, reconcile actual instances on restart and fence the
old owner before granting a replacement. Delegate persistent supervision
to platform providers first. Require the same tests of any future Isomer
supervisor or orchestrator.

### Effects and trust

Derive policies from the operation and its evidence where possible. Decide
determinism, cacheability, concurrent sharing, retry or replay, lifetime,
publication or reconciliation, retention and capabilities independently.
A deterministic command may still require exclusive access. A cacheable
definition gives no evidence that its instance is healthy. When an external
reply is lost, read live state before acting again. Confirm success or
retry with proven idempotency. Stop on an ambiguous effect that could be
duplicated. Test both a lost request and a lost acknowledgement.

A digest establishes integrity relative to a trusted reference. Establish
provenance, authorization, confidentiality, freshness and reproducibility
separately. Provide secrets as opaque execution-scoped capabilities. Use
safe version evidence or restrict reuse and sharing. Keep secret values
out of plans, locks, keys, logs and artifacts. Protect readers, writers,
journal references, retained installations and rollback generations from
collection. Mutable user data is outside the cache.

Apply the [storage contract](#storage-and-execution-contract) independently
to local, replicated and federated content or metadata. Require verifiable
inputs, worker identity, isolation evidence and output verification across
heterogeneous workers before admitting distributed results. A store can
supply bytes without being trusted to execute a job.

## Design tests

Use these seven questions when adding a public construct or qualifying
a faster execution path.

1. Which value does the computation produce, and which projection does
   each consumer need?
2. Which observable inputs could change that value or its error, including
   unsuccessful lookups, configuration, tools and runtime semantics?
3. Where does [construction stop for this dependency](isomer-incrementality.md#choose-ownership-per-dependency)?
   Can the consumer substitute a verified foreign product or build deeper?
4. Which native resolver owns the relationship? Generate handles from
   its answer. Handwrite only missing relationships and policy.
5. What is the smallest sound observation and the smallest independently
   executable unit? Preserve native authority until its replacement has
   an independent equivalence check.
6. Who grants permission to read, execute or publish? A request for a
   description and a successful cache lookup confer no such permission.
7. Can a library compose the result from existing operations? Require a
   new semantic obligation before extending the trusted evaluator.

## How the layers fit together

Read the table from the user's request down to storage. These
responsibilities can share an implementation. A pure directory needs no
execution provider. A project may build a compiler for one dependency and
use a verified external tool for another. Prefer composing an existing
ecosystem adapter or library. Add an engine primitive only when the
operation needs distinct validation, execution or publication semantics.

| Responsibility             | Decision and current boundary                                                                                                                                                   |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Environments               | Choose the desired system or workspace. Cross-project composition is future work.                                                                                               |
| Products                   | Select named deliverables such as a CLI or an app. Only the bounded [supported operations](../packages/isomer/README.md#run-a-transform) can run.                               |
| Project-owned recipes      | A [project manifest](../packages/meerkat/Isomer.ts) combines handles and local artifacts.                                                                                       |
| Reusable domain constructs | [Swift executable](../packages/isomer/src/Swift.ts) and [macOS app](../packages/isomer/src/Application.ts) recipes describe intended work. Both are planning only.              |
| Native discovery           | [SwiftPM discovery](../packages/isomer/src/SwiftDiscovery.ts) derives executable selectors. Native manifests retain ownership of relationships and settings.                    |
| Artifact algebra           | [Immutable declarations](../packages/isomer/src/Declaration.ts) compose files, directories, tools, executables and receipts.                                                    |
| Action algebra             | Bind inputs, tool, arguments and output. Only the qualified subset can cross [admission](../packages/isomer/src/snapshot.blood).                                                |
| Declaration and planning   | [Effect](https://effect.website) requests evaluation. The [Blood planner](../packages/isomer/src/plan.blood) checks structure, dependencies, requirements and known identities. |
| Incremental evaluation     | Compare observed inputs and consumed results. The [self-build](isomer.md#step-2) has measured reuse for specific operations.                                                    |
| Execution coordination     | The [owner](../packages/isomer/src/main.blood) coordinates requests, recovery and publication.                                                                                  |
| Execution providers        | The [sandbox boundary](#replacing-a-sandbox-backend) requires independent qualification per operation and platform. General native execution remains open.                      |
| Persistence                | The [local journal and artifact store](#durable-artifacts-and-execution) separate metadata from content. Remote storage is deferred.                                            |

## Project manifests

Put `Isomer.ts` at a project's root beside its native manifests. The project
owns the recipe. Export each addressable target by name and use
[Isomer's typed constructors](../packages/isomer/src/Goals.ts) to describe
it. Keep helpers in the project's `src/` when needed. Importing a declaration
must perform no filesystem discovery, process execution or installation.
[Isomer](../packages/isomer/src/Client.ts) controls evaluation.

[Meerkat](../packages/meerkat/Isomer.ts) selects a product, an executable
target and a source file. Its
[caller](../packages/meerkat/src/Isomer.integration.ts) resolves
the manifest module and supplies its parent as the source root. The working
directory never selects inputs. Only a workspace may use `.` for
the root. The [planner](../packages/isomer/src/plan.blood) rejects parent
traversal and embedded dot components. Keep the root outside the portable
proposal and preserve it with each target if a repository-level
`Isomer.ts` later composes projects.

[Package.swift](../packages/meerkat/Package.swift) and
[Cargo.toml](../packages/meerkat/Cargo.toml) retain their dependency graphs.
[SwiftPM](https://www.swift.org/documentation/package-manager/) reports
declared products and targets separately. The [generated handles](../packages/meerkat/src/SwiftExecutables.ts)
preserve spelling, including a product and target both called `meerkat`.
The test checks the current projection before relying on those names and
verifies that realization refuses either operation. An ordinary plan
validates structure only. It cannot certify that a native selector exists.
Source delivery can proceed independently.
The [named CLI](../packages/isomer/src/Cli.ts) uses a
[confined loader](../packages/isomer/src/Manifest.ts) and a
[restricted interpreter](../packages/isomer/src/Interpret.ts).
[Acorn](https://github.com/acornjs/acorn) parses a JavaScript-compatible
subset of TypeScript. No project module runs through the host module
loader. The interpreter permits named imports, constant declarations,
string literals, arrays of string literals, records, literal member
selection and a closed list of pure constructors. It accounts for every
imported helper and checks the
whole module, including unselected initializers. This conservative choice
can reject a safe target when a sibling uses an unsupported expression.
[Ordinary library use](../packages/isomer/src/Goals.ts) allows functions
and pipelines in trusted code. Such calls do not automatically become
available to restricted modules.

[Isomer's own manifest](../packages/isomer/Isomer.ts) imports a separate
[bootstrap declaration](../packages/isomer/src/Bootstrap.ts). The
[build driver](../packages/isomer/src/Build.ts) remains
a trusted provider tied to its own project root. It can start without
generated modules. No claim of arbitrary library loading, provider
hermeticity or complete self-hosting follows from that demonstration.

## Separate the decisions

[Mokhov, Mitchell and Peyton Jones, _Build systems à la carte: Theory and practice_](https://doi.org/10.1017/S0956796820000088)
separate the scheduler from the rebuilder (sections 4–6). Their distinction
between knowing the dependencies up front and discovering them from values
also matters here. Prefer applicative composition for known edges, such
as a compiler and its source. Use monadic discovery when one answer
determines the next request, such as imports selected by a generated
source. The restricted loader resolves its static module graph. Dynamic
discovery belongs to tracked evaluation, never an ambient manifest read.

Use this sequence for a build, test, pin refresh and installation alike.
A refresh can propose a new immutable lock value. Only an explicit write
can change the live lockfile. A frozen build must consume the selected
pins without resolving newer inputs. Those lifecycle goals remain
[roadmap work](roadmap.md#in-progress).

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

Use the [incrementality contract](isomer-incrementality.md) to map a
changed observation to a tool invocation. Treat ownership as a choice for
each dependency. Building a compiler from source changes the work Isomer
must plan. It grants no new permissions to the worker.

## What to borrow and what to test

These are design decisions from primary sources. None of these systems
becomes a runtime dependency. Revisit each decision when its workload
reaches the [target ladder](isomer.md#target-ladder).

Three comparisons matter most before stabilizing the API.

- [Brioche projects](https://brioche.dev/docs/core-concepts/projects/)
  expose build entrypoints through module exports. [Typed recipes](https://brioche.dev/docs/core-concepts/recipes/)
  distinguish the expected artifact kind. Its [statics](https://brioche.dev/docs/core-concepts/statics/)
  can resolve downloads early and record their hashes. Keep type-directed
  composition and named selection. Require a separately authorized pin
  refresh so inspection cannot silently lock a newly observed download.
  A changed response at an unchanged URL must leave a frozen pin intact.
- [Tangram](https://www.tangram.dev/) makes a command's
  output addressable before checkout. Preserve that separation for Isomer
  receipts. A retained object and a missing destination require different
  decisions. A destructive checkout still needs permission.
- [Dagger](https://docs.dagger.io/using/calling-functions/) exposes typed
  module functions through a generic CLI and supports chaining. Keep
  `eval` independent of the project's vocabulary. Isomer initially selects
  immutable named values. Parameterized functions and library composition
  need a wider, still restricted language. A project can name a file
  `build` without selecting the bootstrap provider.

| Source and mechanism                                                                                                                                                                                                                                                                   | Isomer decision                                                                                                                                                              | Counterexample to keep                                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| [Bazel platforms](https://bazel.build/concepts/platforms), [Skyframe](https://bazel.build/reference/skyframe) and [sandbox limits](https://bazel.build/docs/sandboxing)                                                                                                                | Separate client, worker and target. Track semantic reads and prune downstream work when a recomputed value is equal. Require evidence beyond a private working directory.    | An absolute host path changes a result with identical declared inputs.                              |
| [Pants inference](https://www.pantsbuild.org/dev/docs/introduction/how-does-pants-work) and [process digests](https://www.pantsbuild.org/2.33/docs/writing-plugins/the-rules-api/processes)                                                                                            | Infer likely owners and construct a minimal input tree. Resolve ambiguous imports with the native toolchain or widen the unit.                                               | A new module shadows an existing import without editing its consumer.                               |
| [Buck2 dynamic dependencies](https://buck2.build/docs/rule_authors/dynamic_dependencies/) and [BXL](https://buck2.build/docs/bxl/)                                                                                                                                                     | Let the contents of a declared discovery artifact select later work. Keep custom queries separate from execution and preserve declared output types.                         | A generated manifest switches dependencies without changing the final bytes.                        |
| [Nix store objects](https://nix.dev/manual/nix/stable/store/store-object) and [locking](https://nix.dev/manual/nix/stable/command-ref/new-cli/nix3-flake-lock)                                                                                                                         | Pin resolution separately from realization. Retain references separately from a tree's contents. Verify the runtime closure before transfer, materialization and collection. | A copied executable loses a referenced library after collection.                                    |
| [Meson introspection](https://mesonbuild.com/IDE-integration.html)                                                                                                                                                                                                                     | Generate selectors from the configured view when configuration matters. Preserve each resolver's scope.                                                                      | A source-only listing omits the build options that enable a target.                                 |
| [Guix full-source bootstrap](https://joyofsource.com/the-full-source-bootstrap-building-from-source-all-the-way-down.html) and [GNU Mes](https://www.gnu.org/software/mes/manual/mes.pdf)                                                                                              | Model the seed, intermediate tools and source closure explicitly. Select a stopping point per dependency.                                                                    | A source-built compiler still trusts an opaque compiler used for its first stage.                   |
| [Please caching](https://please.build/cache.html)                                                                                                                                                                                                                                      | Measure reuse of intact local outputs separately from retrieving a cached successful result.                                                                                 | Disabling a remote cache still leaves warm local products in a supposed clean control.              |
| [Shake](https://shakebuild.com/) and [rustc incremental queries](https://rustc-dev-guide.rust-lang.org/queries/incremental-compilation-in-detail.html)                                                                                                                                 | Validate dynamic reads in demand order. Stop at a changed selector, then compare the newly demanded answer before propagating.                                               | A removed dependency fails even though the new branch never requests it.                            |
| [GNU Make prerequisites](https://www.gnu.org/s/make/manual/make.pdf#page=36) and [Ninja depfiles](https://ninja-build.org/manual.html)                                                                                                                                                 | Distinguish ordering from value dependencies. Treat emitted positive reads as partial evidence until lookup misses are covered.                                              | A clean consumer runs before its generated header, or a newly present header changes search order.  |
| [Cargo build scripts](https://doc.rust-lang.org/cargo/reference/build-scripts.html), [CMake toolchains](https://cmake.org/cmake/help/latest/manual/cmake-toolchains.7.html) and [SwiftPM manifests](https://docs.swift.org/package-manager/PackageDescription/PackageDescription.html) | Native tools own product membership and resolution. Track configuration, build tools, target libraries and SDKs separately.                                                  | A build script runs on the worker but selects target-specific sources.                              |
| [Gradle build cache](https://docs.gradle.org/current/userguide/build_cache_concepts.html)                                                                                                                                                                                              | Require repeatable outputs and test relocatability separately from isolation.                                                                                                | Different build roots leak into binaries. Repeated icon compilation changes bytes on the same host. |
| [Remote Execution API](https://github.com/bazelbuild/remote-apis/blob/main/build/bazel/remote/execution/v2/remote_execution.proto)                                                                                                                                                     | Separate action lookup from content storage. Consider a transport adapter only after local semantics qualify.                                                                | An action record survives eviction of a required blob.                                              |

### Graph views and revisions

Keep one computation and derive each view from its evidence. A declared
edge, a platform-selected edge, a demanded read and an executed native job
answer different questions. In particular, an installation receipt does
not establish that a compiler ran. A useful explanation names the observed
change, the projection consumed, the current dependency and the reuse or
execution decision. Do not infer that chain from elapsed time.

| Source                                                                                                                                                                                           | Requirement and counterexample                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [DICE transactions](https://github.com/facebook/buck2/blob/main/dice/dice/src/api/transaction.rs) and [projections](https://github.com/facebook/buck2/blob/main/dice/dice/src/api/projection.rs) | Tie related reads to one revision. Comparing a book's title cannot justify reusing its contents. A transaction over reported values still needs a coherent filesystem capture.                                      |
| [Buck2 query views](https://buck2.build/docs/concepts/buck_query_language/)                                                                                                                      | Derive declared, configured and executable views from the same computation. A declared test target can be absent from the configured plan. Keep the actual trace separate from that plan.                           |
| [Transitive sets](https://buck2.build/docs/rule_authors/transitive_sets/)                                                                                                                        | Share common traversals when the consumer observes a set. Two names for one file still require two output paths. Flattening a shared subtree for every ancestor can turn linear construction into exponential work. |
| [Salsa backdating](https://salsa-rs.github.io/salsa/reference/algorithm.html)                                                                                                                    | Track verification separately from value changes. A helper can change while the Boolean seen by a parent stays equal. Replace the child's evidence even if the parent reuses its answer.                            |
| [Adapton](https://matthewhammer.org/adapton/)                                                                                                                                                    | Demand only the selected branch. A cycle in an unselected branch must not fail evaluation. Selecting it must fail before publishing.                                                                                |
| [Shake dependencies](https://shakebuild.com/manual) and [rustc read order](https://rustc-dev-guide.rust-lang.org/queries/incremental-compilation-in-detail.html)                                 | Validate the selector before demanding later reads. Switch branches with equal answers, deny access to the obsolete branch, then change the new branch alone. Compare the trace and answer with a fresh run.        |

The [current rule implementation](../packages/isomer/src/reuse.blood)
validates a per-goal memoized trace inside one supplied environment
(evaluating each demanded goal at most once per request).
The [named loader](../packages/isomer/src/Manifest.ts) checks a static
import graph. The [artifact planner](../packages/isomer/src/plan.blood)
constructs a postorder plan. These views do not yet share a universal
node identity or revision service. Preserve each owner until a concrete
example requires a shared representation.

### Questions before widening reuse

- **Identity.** Which rule, schema and tool changes invalidate old results?
  Test a persisted answer across an incompatible reader and a changed
  configuration on only one target. Propagate execution and target
  platforms independently through generators.
- **Failures.** Which errors are reproducible values under a complete
  trace? Distinguish a missing file from denial, interruption, transient
  I/O failure and missing evidence. Retain the last good publication.
- **Resources and retention.** Bound runnable work, memory and expansion
  separately. Cancel one waiter while another still needs the result.
  Collect a shared subtree only after readers, owners and retained
  receipts release every reference. Exercise recovery across collection.
- **Determinism.** Repeat in independent roots and vary enumeration order,
  locale and scheduling. Withhold reuse on an unexplained difference.
- **Extensibility.** Can user libraries compose without acquiring ambient
  authority? Require the same answer, current observations and refusals
  for a one-shot request and a persistent owner after edits and restart.
  Compare runtimes, a resident service or alternate storage only against
  a measured limitation and the same independent controls.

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
Use that identity only for planning. For a [trusted project tree](../packages/isomer/internals.md#load-a-declaration)
use the digest of the stored [directory manifest](../packages/isomer/src/tree.blood).
It preserves file bytes and empty directories. It rejects links and
executable members. Verify the complete closure and the materialized
copy before selection. Persistent destinations additionally require
durable staging and an atomic switch.

| Requirement | Authority and reuse boundary                                                                                                                          |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pure        | Closed literals and projections can use content identity under the same semantics. A tree with a pending child stays pending.                         |
| Observe     | Revalidate source, tool, environment, directory membership and negative probes against the same snapshot. A denial or error cannot stand for absence. |
| Isolate     | A declaration requests isolation. Require the independently verified execution evidence below before either publishing or sharing.                    |
| Reconcile   | Materialization, signing and activation require destination authority and live verification. Never replay a cached success as a side effect.          |

An action identity covers the semantics, ordered arguments, executable
and input trees, declared outputs, relevant environment, working directory,
toolchain, SDK or sysroot, execution and target platforms, and effective
capabilities. Keep trust scope and current authorization checks even when
all bytes match. The client machine matters only through observed inputs.
Worker selection is a separate predicate over available capabilities.

For the [binding generator](../packages/isomer/internals.md#binding-generation),
first qualify a single immutable toolchain generation. Its owner must
verify the complete SDK, compiler, loader dependencies, emitter, validator
and policy inputs at import. Bind each action to that generation for
its entire lifetime, including unsuccessful include probes. Prevent
replacement while readers hold it. Exercise an upgrade during a read,
corrupt a retained file, add an optional header and change the lint policy.
Require the old complete answer, the new complete answer or a refusal.
Until the provider proves those properties, keep observing the actual
compiler and validating both destinations. A path, timestamp, package
version or installer receipt alone cannot authorize a hit.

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
keep the client, planning and runtime imports. Replace the recipe imports
and the definitions of `app`, `mac` and `goal` with this [generator declaration](../packages/isomer/src/Goals.integration.ts).
Leave the rest of the command intact.

```ts
import { Files, action } from "@universe/isomer";

const generator = action({
  executable: Files.tool("bin/openapi-blood", "LinuxARM64"),
  inputs: Files.tree({ "api.yaml": Files.source("spec/antfly.yaml") }),
  arguments: ["api.yaml", "antflysdk", "client"],
  output: "client",
});
const goal = Effect.succeed(
  plan(generator, { execution: "LinuxARM64", target: "LinuxX86_64" }),
);
```

The last row requests an isolated action with two inputs, the tool and
the directory. The output remains `Pending`. To inspect a rejected plan,
change only the tool's platform to `LinuxX86_64` and replace the body
of the `inspect` callback with the expression below. `Effect.flip` lets
you print the typed error. Expect `InvalidRequest` before either path opens.

```ts
goal.pipe(
  Effect.flatMap((request) => evaluate(request)),
  Effect.flip,
  Effect.flatMap((failure) => Console.log(failure)),
);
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

| Data                                                      | Authority                                        | What a restart can recover                                   |
| --------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------ |
| Raw bytes and versioned directory manifests               | Content-addressed files                          | Objects that still match their digest and length             |
| Action result, evidence references and profile            | Turso transaction                                | The last complete candidate, subject to revalidation         |
| Admitted request, replay policy, attempt number and state | Execution journal in the same transaction domain | Which work to reconsider and which attempt can still publish |
| Live process, open descriptors and waiters                | Worker and coordinator                           | None of these survive by virtue of a stored result           |

The first two alternatives were a database containing all bytes and
filesystem records alone. Even the self-build archive exceeds practical
inline row bounds. A database-only design would need a new binary or chunking interface.
Filesystem records alone would need a separate protocol to change the
result, evidence and ownership together. Small rule, projection, slot and
journal records live in the [relational MVCC owner](../packages/isomer/src/owner.blood)
(`store/owner.db`). This choice makes no performance claim.

### Storage and execution contract

Start with one exclusive Blood owner per private root and trust scope.
Schedule demanded work serially. Let the rebuilder validate candidates
independently of scheduling. These operations describe responsibilities
inside that owner. They require no network protocol or separate services.

| Operation         | Required behavior                                                                                                                                                                                  |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Admit and claim   | Record the immutable request, profile and replay policy before acknowledging durable work. Bind a fresh attempt to this request and owner generation.                                              |
| Lookup and verify | Find a candidate by action identity. Check producer trust, current authorization, observations and the entire artifact and evidence closure before reuse.                                          |
| Put and get       | Identify bytes by algorithm, digest and length. Verify writes and reads. An artifact adds kind, mode and references. Its identity excludes storage locations.                                      |
| Execute or cancel | Run only admitted work with the required capabilities. The executor can return staged objects and evidence. Only the owner can retire an attempt or publish.                                       |
| Publish           | Pin verified durable objects first. In one transaction check ownership, commit the result and evidence references and finish the attempt. A rejected completion leaves the previous result intact. |
| Recover           | Read the committed state after a lost reply. Fence old attempts before retrying eligible work. Reconcile external effects against live state.                                                      |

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

1. Hash raw bytes with SHA-256 and retain the byte length. Include the
   executable flag in [file identity](decisions.md#separate-artifact-identity-from-filesystem-projection-2026-12-29).
   A canonical directory manifest commits to the format version, sorted
   names, entry kinds and child identities. Reject duplicate names and
   target aliases. Keep executable entries, links and special files out
   of the current walker. Keep the planner's provisional hashes separate.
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

### Qualifying filesystem projections

After the [store milestone](isomer-store.md), qualify this change before
the general engine materializes its first built program. Split stored
artifacts from invocation and receipt results across the [planner](../packages/isomer/src/plan.blood),
[declarations](../packages/isomer/src/Declaration.ts), recipes and consumers.
Regenerate the [schema](../packages/isomer/src/Schema.ts) and
[product handles](../packages/meerkat/src/SwiftExecutables.ts) together.

1. Round-trip an executable entry through [publication](../packages/isomer/src/work.blood)
   and [recovery](../packages/isomer/src/owner.blood). Compare the
   same bytes with opposite flags. Require one blob, distinct file and
   ancestor identities, and stable digests for unchanged manifests.
2. Use a first-stage output directly as a second-stage tool. Run a module
   without execute permission through its declared runner. Store a
   cross-built binary without running it.
3. Enforce a `0600` delivery, detect permission drift and check that the
   artifact digest stays unchanged. Test a candidate default of `0444`
   for data and `0555` for executable files and directories beneath a
   private `0700` root. A fixed modification time requires fresh consumer
   state or independent invalidation on every relevant change. The
   [preserved-time experiment](isomer.md#native-inputs) shows why.
4. Round-trip link target bytes. Before admitting links, prove containment
   through intermediate links and reject cycles and escapes. A repository
   tree can contain links that leave an individual package. Qualify
   destination links separately.
5. On macOS, test ordinary inputs without extended attributes, ACLs or
   special flags. Reject uncontrolled differences. Qualify signed products
   separately and preserve required metadata inside [archive bytes](../packages/meerkat/Tools/Bundler/Bundler.swift).

### Recovering work

Today the [coordinator](../packages/isomer/src/coordinator.blood) groups
requests in memory and permits one client replay after connection loss.
The [rule evaluator](../packages/isomer/src/protocol.blood) and
[projection evaluator](../packages/isomer/src/projection.blood) store
completed values. The [standalone journal](../packages/isomer/src/work.blood)
persists admissions separately. Callers can list unfinished jobs and resume
them by ID with the same executable after the sources disappear. Cancellation
requires the exact generation, attempt and random nonce. An intact restart
preserves the ticket. After restoring an older database, [rotate pending
tickets offline](../packages/isomer/internals.md#evaluation-boundary)
before admitting clients. A materialization conflict remains visible until
the destination can be reconciled. There is no background scheduler.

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
owner. It reopens the database for each transition. It streams object reads
and writes through 64 KiB chunks under a 512 MiB per-object limit, and
exercises multi-chunk hashing, staging and file copy. The
[tree implementation](../packages/isomer/src/tree.blood) extends this to
directory manifests (`TreeV1`), verifies each referenced object, and streams
multi-chunk file objects through `Write`, `Expand` and `Compare`. The
[model](../packages/isomer/src/evaluation.qnt) checks stale and cancelled
attempts and all subsets of the old and new objects. See the
[restart results](isomer.md#storage-and-worker-experiments). Automatic
recovery, concurrent collection and power-loss testing remain open.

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

| Operation        | Backend responsibility                                                                                                                                   | Owner responsibility                                                                                                                                              |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `probe(request)` | Report the current profile and available controls without starting the program.                                                                          | Match the exact profile to independent qualification for this workload. Reject any missing control before launch.                                                 |
| `run(ticket)`    | Recheck the profile at launch. Enforce the policy through descendant exit. Return the ticket, enforced controls and private output and trace references. | Reject a changed ticket, incomplete enforcement, missing evidence or failed cleanup. Verify the actual artifacts and dependencies before considering publication. |
| `cancel(ticket)` | Block a late start, stop descendants and clean up. Repeating cancellation must be safe.                                                                  | Revoke publication rights first. Discard racing replies. A retry gets a fresh ticket.                                                                             |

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

First identify the [operation under test](isomer-incrementality.md#qualify-a-smaller-unit).
A [manifest inspection](../packages/isomer/internals.md#load-a-declaration)
can qualify for a restricted syntax without qualifying the selected
provider. Test an unselected effectful initializer, a changed import map,
a newly present nested configuration and an unchanged result reached
through a different helper. Verify the current evidence even when the
consumer sees equal bytes. For a supported install, change or remove the
destination and revoke write permission between demands. A previous
receipt must neither hide drift nor authorize repair.

Apply the following checks to each execution provider.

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
