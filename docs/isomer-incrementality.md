# Isomer incrementality

Track the smallest fact that can change a requested result. Run the smallest
unit the responsible tool can safely execute for that change. A declaration
can explain why a module needs work even when the compiler must see the
whole module. Let the compiler choose its internal jobs and measure what it
actually did.

This is the contract for extending [Isomer](../packages/isomer). The
[target ladder](isomer.md#target-ladder) records which boundaries work
today. The [evaluation contract](../packages/isomer/internals.md#evaluation-contract)
defines correctness even when there is no evidence for a shortcut.

Distinguish three decisions for each edge.

| Decision                                 | Evidence                                                                                                                                            |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Which semantic fact changed?             | The consumer's equality test. An edit from red to blue changes the file while preserving its presence.                                              |
| Which native unit can run independently? | A supported entry point and its complete observations. One declaration may still require a module build.                                            |
| Which result pays to cache?              | A measured saving after discovery, validation, storage, startup and delivery. Both binding projections can hit while the command misses its budget. |

Use the [graph views](isomer-design.md#graph-views-and-revisions) to
explain each result. Count unique computations separately from demanded
occurrences. Charge every emitted path and its bytes even if all paths
use the same object. Compare a shared subtree with independently built
copies. Test the exact node and byte budgets and exceed each separately.

## Map a change to work

For each requested product, make the following decisions visible in its
trace. A reviewer should be able to follow one edit through every selected
action and explain every omission.

1. **Resolve membership.** Ask the native resolver for the configured
   product, its dependencies and generated inputs. Record the observations
   that can change that answer, including search order, absent candidates,
   directory membership and flags. A new file can shadow an
   import without changing any previously read file. If discovery cannot
   prove its inputs complete, repeat discovery.
2. **Find the affected facts.** Identify each observation by the question
   asked and its context. Compare the answer separately. A file's existence,
   bytes and exported declarations are different answers. A syntax diff can
   suggest candidates. Only a complete dependency relation can exclude the
   others. Preserve dependencies through generated values and configuration
   changes, including removals.
3. **Follow current demand.** Validate reads in dependency order against one
   snapshot. At a changed selector, follow the new branch and skip reads
   unique to the old one. Replace the old edges even if the new
   answer compares equal. A later edit to the newly selected input must
   reach the consumer. Reject a cycle on the demanded path.
4. **Select executable work.** Map each affected fact to every consuming
   native unit. One fact can affect many units and several facts can require
   the same unit. Include prerequisites, coupled outputs and actions the
   tool schedules together. Join identical demands under the same
   [action identity and permissions](isomer-design.md#artifact-identity-and-execution).
   If the tool offers no independent entry point, request the nearest
   enclosing supported operation. Revisit the selection as discovery or
   execution reveals new dependencies.
5. **Stop per consumer.** Compare exactly what each edge consumes under the
   same semantics. An unchanged type interface can spare a type check while
   a changed object still requires linking and testing. Include diagnostics,
   source locations, inlined bodies and metadata wherever observable. If
   equality is uncertain, propagate. Publish the new evidence together with
   the result under the [publication rules](isomer-design.md#storage-and-execution-contract).

Widening work is safe only inside an already authorized boundary. Missing
dependency information can require a full native build. An untracked read
precludes reuse. A denied read, incompatible worker or missing isolation
guarantee must never turn into permission to run elsewhere or report absence.

For example, the [declaration loader](../packages/isomer/src/Manifest.ts)
reads a project manifest and follows its static imports. Selecting an
alias also observes the import map and the absence of a nearer package
scope. A generated selector is a dependency of that declaration, while
the native resolver still owns its meaning. A change of alias can leave
the selected value equal. Update the observations even if a consumer
can stop at that value. The loader currently rereads the graph. Its
digest alone cannot skip discovery or authorize execution. A
[pinned realization](../packages/isomer/internals.md#load-a-declaration)
checks it together with the exact execution snapshot. A selector edit
that preserves the proposal can reuse the same job after discovery.
It cannot satisfy a revision that still requires the prior selector.

Keep two questions separate when [scoring a change](isomer.md#score-one-change).
Which output groups changed in an independent build? Which invocations
could a complete dependency trace have safely excluded **before** running
the compiler? In the [eviction trial](isomer.md#saved-generations) one
of two groups changed. Report 50% precision against changed groups and
leave safely avoidable work unknown. An unchanged library in one trial
cannot justify omitting that invocation on the next edit.

## Choose ownership per dependency

For each product, dependency and tool role, choose where construction stops.
Accept a verified external artifact, delegate a build to its native driver,
or compose independently supported operations. Apply the same choice to
the driver and its dependencies. A project can build its generator from
source while consuming an externally supplied compiler and SDK. Record the
choice and provenance in the plan. A single project-wide level would lose
that distinction.

| Product or role                                                                              | Who owns the work                                                                                                                                                                                                                                                                                                                   | Smallest defensible decision                                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Isomer bindings](../packages/isomer/internals.md#binding-generation)                        | [Blood](https://blood-lang.org) supplies the declarations. Isomer requests service and schema separately.                                                                                                                                                                                                                           | Compare the observed exports. An [optional include](../packages/isomer/src/Bindings.integration.ts) can change service emission with identical main header bytes. A schema change alone can leave the service reusable. Validate both generated files.                                                                                      |
| [Self-build](../packages/isomer/src/bootstrap.blood)                                         | The bootstrap delegates to [Cargo](https://doc.rust-lang.org/cargo/) and Blood.                                                                                                                                                                                                                                                     | [Standalone requests](../packages/isomer/internals.md#cargo-and-overlapping-requests) still run Cargo. The [Blood receipt](../packages/isomer/internals.md#when-blood-runs) binds two output groups to one input inventory. Try either saved generation's proof before rebuilding the header and library together or the engine separately. |
| [oxlint-effect](../packages/oxlint-effect)                                                   | The [host recipe](../packages/oxlint-effect/src/Build.ts) compiles and probes. The [Isomer consumer](../apps/cli-universe/src/Isomer.integration.ts) snapshots and installs.                                                                                                                                                        | A [wrapper-only edit](../packages/oxlint-effect/src/Inputs.ts) should refresh the package and probe without invalidating native inputs. Count the independent clean comparison separately.                                                                                                                                                  |
| [Meerkat filter tests and extension](../packages/meerkat/README.md#check-the-network-filter) | In the [filter fixture](../packages/meerkat/src/Filter.integration.ts), [SwiftPM](https://docs.swift.org/main/documentation/packagedescription/target/) resolves each [manifest profile](../packages/meerkat/Package.swift). The [Swift driver](https://github.com/swiftlang/swift/blob/main/docs/Driver.md) chooses compiler jobs. | When both profiles are requested and membership is unchanged, a test-only change can spare the extension. A library edit reaches both. Prove compatibility before sharing their library products.                                                                                                                                           |
| [TCC CLI and tests](../packages/macos-tcc)                                                   | The [control](../packages/isomer/src/Privacy.integration.ts) delegates shared dependency resolution, compilation and linking to SwiftPM.                                                                                                                                                                                            | A test edit should leave CLI help unchanged. A shared implementation edit must reach both consumers even if the exported signature stays equal.                                                                                                                                                                                             |
| [OpenAPI Blood](../packages/openapi-blood)                                                   | The [native recipe](../packages/openapi-blood/src/Generator.ts) builds the generator. The [consumer](../apps/cli-universe/src/IsomerGenerator.integration.ts) requests two independent data trees.                                                                                                                                  | Check the generated client and the endpoint inventory separately. A status change can affect only the client. A spelling change can affect only the inventory.                                                                                                                                                                              |
| [Antfly SDK](../packages/antfly/SDK.md)                                                      | The [owner](../packages/antfly/src/Sdk.ts) generates the SDK and supplies its mode inventory. The [consumer](../apps/cli-universe/src/IsomerAntfly.integration.ts) requests each published product and locked package separately.                                                                                                   | An edit to a delivered file changes only its containing tree. Verify all leaves, restore mount modes and compile against the reconstructed SDK after reverting.                                                                                                                                                                             |
| [Meerkat runtime](../packages/meerkat/src/RuntimeBuild.ts)                                   | Cargo produces a static library. The [manifest](../packages/meerkat/Package.swift) chooses a search path and SwiftPM performs the link.                                                                                                                                                                                             | A stable header can spare compilation. An archive restored at the same path with unchanged size and timestamp can leave a stale executable. Verify the archive separately and make its identity visible to the link.                                                                                                                        |
| Linux toolchain built from source                                                            | Future experiment following the [Guix bootstrap](https://joyofsource.com/the-full-source-bootstrap-building-from-source-all-the-way-down.html).                                                                                                                                                                                     | Name the seed, build driver and host assumptions. Build each compiler stage with a preceding stage. Audit the complete closure before claiming independence from a host toolchain.                                                                                                                                                          |

Apply [progressive ownership](isomer-design.md#choose-ownership-independently)
to each row. Record the provider's exact input and output obligations,
the candidate replacement, what still requires delegation and an independent
test of equivalence. Preserve a path from tool invocations to compiler
jobs, semantic queries and the smallest result each consumer actually
uses. Keep the coarser unit when the tool cannot expose complete evidence
or independently replay the smaller one.

### Input closure: sealed and open

Where construction stops (verified external artifact, native driver, or
composed operations) is independent of **input closure** — whether Isomer
knows and enforces every read made by an execution step:

- **`Sealed`** — Isomer stages only the declared input closure and the
  sandbox denies every other read. Because every read is accounted for in
  the key, Isomer may soundly skip execution and reuse a recorded output.
- **`Open`** — The run may read outside the key (for example, a workspace
  root, sibling crates, or a toolchain cache). Isomer must execute the
  tool every time, letting the tool's own cache decide freshness, and
  captures and verifies the declared outputs rather than skipping the run.

The two axes combine cleanly: a verified external artifact has no run (its
digest decides), while any run — whether driven by a native tool or
composed by Isomer — is either `Sealed` or `Open`. Today `cargo`,
`swift`, `napi`, `blood`, and `bun` all run in **`Open`** mode; `bun` and
`blood` are the first candidates for promotion to **`Sealed`** once their
exact dependency closures are staged and enforced.

For a [trusted tree](../packages/isomer/src/Project.integration.ts), the root
selects a coherent input. The declaration and job identities still depend
only on their respective observations. Change an unused sibling and require
a new root with the same revision and a warm hit. Remove its stored bytes
and refuse that root altogether. Report the full verification cost even
when execution reuses the job.

Run `mise run isomer:granularity` for two disposable native controls.
The [Cargo fixture](../packages/isomer/src/Cargo.integration.ts) checks the
set of artifacts Cargo reports as rebuilt and compares four products byte
for byte. The [Swift fixture](../packages/isomer/src/Swift.integration.ts)
asks SwiftPM for membership on every trial, disables batching and counts
primary compilations. It compares the executable's output with a clean
scratch build. The two membership changes allow extra work within the
resolved set.

Run `mise run isomer:link` for the [archive test](../packages/isomer/src/SwiftLink.integration.ts).
An unchanged Swift caller uses two equal-sized static archives with
different answers and the same modification time. The test compares a fixed
path and the directory returned by each materialization receipt against
fresh executables. The fixed path is diagnostic. Isomer must reuse the
original receipt on repeat and revert. Its path must trigger one link on
each change with no further Swift compilations. The unchanged request must
skip both.
These controls leave scheduling with the driver. They cover only the
specific inputs and configurations tested.

For a restored external library, keep the verified bytes stable throughout
the build. Bind the selected directory to the consuming linker invocation
and rule out competing libraries in its search order. If the host cannot
establish those conditions, use a fresh build with verified inputs. A
digest only identifies the archive. It cannot stand in for the rest of
the product's dependencies or authorize a shared build directory.

Use `mise run isomer:filter` for the two real filter profiles. The
fixture compares Swift Testing event IDs, executed test markers, the
library interface and linked extension text against independent clean
requests. It never installs or runs the extension. Preserving the scratch
path length matters for the text comparison. This test leaves internal
compiler scheduling to the driver. A SwiftPM trace records compilation,
module emission and linking separately from profile requests. Count a
batched compilation as one event even when it names several inputs.

For `mise run isomer:tcc`, set `ISOMER_SWIFT_CACHE` to the absolute path
of a disposable SwiftPM cache containing the [locked dependency](../packages/macos-tcc/Package.resolved).
The [test](../packages/isomer/src/Privacy.integration.ts) only permits local
Git transport. It checks the resolved revision and lockfile, runs the CLI
with `--help` and exercises the test suite with a fake pane and clock.
It makes no changes to privacy settings. Both products share one scratch
directory in each arm. Each comparison starts its reference arm with a
new directory.

Use `mise run isomer:generator` for the [owner's reproducibility check](../packages/openapi-blood/src/Verify.ts)
and the installed consumer. Only the generated data enters Isomer. The
host runs the executable after each change, so a reused installation
saves no generator invocation.

For `mise run isomer:antfly`, set `ANTFLY_OPENAPI_SPEC` to the local file
from the [pinned client setup](../packages/antfly/README.md#test-the-generated-client).
The owner verifies its digest before generation. This exercise checks
delivery and runs an offline consumer. The [contract mutations](../packages/antfly/src/SdkMutations.ts)
separately test generation against clean assemblies. Neither requires a
live server. Do not infer a generator cache hit from an installation hit.

Keep the execution platform of a generator distinct from the target of its
output. Qualify ARM64 macOS, ARM64 Linux and x86-64 Linux separately. Treat
cross-builds as additional pairs. An external toolchain remains an explicit
choice wherever policy permits it. Never substitute one silently after a
source build fails.

## Why these boundaries

These mechanisms refine the [build system survey](isomer-design.md#what-to-borrow-and-what-to-test).
They guide adapter design without adding a runtime dependency.

| Prior art                                                                                                                                                                                            | Consequence for Isomer                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| [Build systems à la carte](https://doi.org/10.1017/S0956796820000088) and [Adapton](https://matthewhammer.org/adapton/)                                                                              | Separate scheduling from reuse. Let requested outputs determine which dependencies need validation.                                  |
| [rustc query ordering](https://rustc-dev-guide.rust-lang.org/queries/incremental-compilation.html) and [Buck2 dynamic dependencies](https://buck2.build/docs/rule_authors/dynamic_dependencies/)     | A generated selector can change the graph during a build. Replaying every prior read can fail on a dependency that no longer exists. |
| [Salsa backdating](https://salsa-rs.github.io/salsa/plumbing/terminology/backdate.html) and [Bazel change pruning](https://bazel.build/reference/skyframe)                                           | Track when a value changed separately from when it was verified. A recomputation can justify skipping a downstream action.           |
| [Roslyn incremental generators](https://github.com/dotnet/roslyn/blob/main/docs/features/incremental-generators.md)                                                                                  | Project each input to the relevant value before combining many inputs. Test equality against every downstream observation.           |
| [TypeScript builder](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API) and its [shape analysis](https://github.com/microsoft/TypeScript/blob/v5.9.3/src/compiler/builderState.ts) | Distinguish diagnostics from emission. A change to global scope can escape the apparent import graph.                                |
| Swift driver                                                                                                                                                                                         | A job discovered midway through compilation belongs to the measured work. A static list of changed files cannot replace the driver.  |

## Qualify a smaller unit

Start with two independent controls for each pinned toolchain and profile.

- **Correctness.** Run the native goal from clean inputs with isolated
  output and compiler state. Compare the actual installed consumer, output
  bytes, diagnostics, failures and test identities as applicable. Compare
  demanded edges against [fresh evaluation](../packages/isomer/src/evaluate.blood)
  where its model applies. Equal bytes alone cannot detect a stale branch.
- **Selection.** Before running the candidate, derive required analysis
  facts and native actions independently from controlled fixtures, native
  membership and tool traces. A clean build executes extra work. A warm
  driver can also overbuild. Neither count establishes the minimum. Mark
  opaque units unknown and retain the enclosing operation until qualified.

For the filter, run both profiles unchanged, then edit a test, a private
library body and a public declaration separately. Add and remove a source
without editing the manifest. Revert each edit. Remove dependency evidence
and verify that selection widens. Keep separate scratch directories. Record
the product request, jobs the driver ran, links and tests independently.
An unchanged module interface alone cannot excuse skipping a test of changed
runtime behavior.

Apply the [scorecard](isomer.md#scorecard-for-every-step) at both levels.
Report the first unnecessary edge, the first missed unit and every reason
for widening. Count restored outputs, omitted invocations and internal tool
hits separately. Keep the wider path until the narrower one meets the
[comparison targets](isomer.md#comparison-targets) on the same workloads.
