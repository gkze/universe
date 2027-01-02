# Isomer build targets and measurements

**Before expanding to another ecosystem**, demonstrate that its recipes
compose [existing computations](isomer-algebra.md). The
[domain audit](isomer-domains.md) identifies what the planner can represent
and where execution must still refuse a request. Keep this check alongside
the performance and correctness gates below.

**Current step 2 · Self-build.** A [typed build goal](../packages/isomer/src/Bootstrap.ts)
requests native products and both generated modules together. The
[local reuse check](#native-reuse) can omit either or both Blood builds. The
[native input checks](#native-inputs) distinguish the two local Rust crates
and the default Blood test batch. Overlapping builds can share a Cargo
invocation. Standalone builds still run Cargo. The [first consumer](../apps/cli-universe/src/Isomer.integration.ts)
exercises installation and wrapper changes. The [revert experiment](#saved-generations)
separates restoring a saved build from compiling an evicted edit. The
[unrelated inventory comparison](#unrelated-inventory) scales excluded
test files without changing production inputs.

Keep [standalone binding cost](#step-1) open alongside the self-build.
Both paths must meet the [comparison targets](#comparison-targets)
independently. A warm build can save seconds by avoiding compilation
while a single cached emission costs more than regenerating its output.

The [design checkpoint](isomer-design.md) adds typed plans and a bounded
reuse model for ARM64 macOS, ARM64 Linux and x86-64 Linux. Only macOS
has run the native checks. The [storage and worker experiments](#storage-and-worker-experiments)
cover durable admission, recovery and a restricted transform on ARM64 macOS.
General native tools still need qualification.

Use the [walkthrough](../packages/isomer) to try the current build.
Use the [incrementality contract](isomer-incrementality.md) to choose
the smallest operation that can handle a change.
Use the [scorecard](#scorecard-for-every-step) to judge a change and
[current evidence](#current-evidence) to see which tests have run.

## Open questions

Read the [store plan](isomer-store.md) and the [proposed unit of reuse](isomer-reuse.md)
before interpreting a prediction as evidence for another execution model.
Track [foundational choices](isomer-contracts.md#open-choices) separately
from these qualification questions.
Keep resolved decisions in the [decision log](decisions.md#builds-and-verification).
Pause for a decision when competing answers would invalidate ongoing work.
Continue independent qualification while only a provider or target is blocked.

| Question                                                                          | Evidence and current recommendation                                                                                                                                                                                                                                                                  | What it blocks                                                 |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Q1. Which installation changes preserve the producer?                             | [Remapping Cargo sources and omitting link-time debug paths](#toolchain-identity-costs) restored all seven products across the two ARM64 Macs. Keep other installations, flags and platforms unqualified until independently compared.                                                               | Reuse beyond the measured configuration                        |
| Q2. Which provider can keep the toolchain intact between commands?                | The [read-only image trial](#toolchain-identity-costs) blocked writes through the mount. A writable handle to the backing image survived unlinking. Require independent control or repeat validation.                                                                                                | Skipping compiler or validation work                           |
| Q3. Which Blood units can be skipped on an unfamiliar edit?                       | [Retained history](#pinned-realization-and-compiler-controls) produced different binaries after a declaration change. Keep compiler stores partitioned by full inputs until a native change witness survives the clean comparison.                                                                   | Finer compiler reuse                                           |
| Q4. Which execution providers can enforce the required controls on each platform? | The [worker contract](isomer-design.md#qualification-before-accepting-a-worker) requires actual enforcement and independent tests. A plan cannot qualify an execution host.                                                                                                                          | Native execution on unqualified platforms                      |
| Q5. Which link inputs can move between checkout roots?                            | The [engine records absolute archive paths](#toolchain-identity-costs). A stripped copy matched across four builds. Keep the checkout in the key until the extra tool and producer identity qualify.                                                                                                 | Sharing engines across checkout roots                          |
| Q6. Does scoped lifetime require another operation?                               | The [lease model](../packages/isomer/src/evaluation.qnt) explores readiness, cancellation and uncertain recovery. Test the [assumptions](isomer-algebra.md) against a real provider before introducing another primitive.                                                                            | Long-lived service execution                                   |
| Q7. Can a smaller native operation be omitted safely and profitably?              | [Retire the package predictor](decisions.md#cargo-decides-native-package-freshness-2026-12-29). Keep native drivers authoritative in `Open` [input-closure](isomer-incrementality.md#input-closure-sealed-and-open) mode; require `Sealed` input staging before treating any native run as reusable. | Promoting a native tool from `Open` to `Sealed` reuse          |
| Q8. What post-cutover owner hardening remains?                                    | Production rule routing, projections, artifact slots, and work journals are unified on `owner.blood` (`0.9.0-pre.10`, `OWNER_FORMAT = 1`) with startup reconciliation, cancelled-snapshot retry, and `owner_finish`/`owner_deliver` crash tests under the [store contract](isomer-store.md).         | Retiring probe scaffolding                                     |
| Q9. Can a restored store safely resume?                                           | [Fresh tickets and explicit delivery](decisions.md#rotate-pending-tickets-after-restoring-a-build-journal-2026-12-29) cover the tested tree case. Extend the comparison against fresh evaluation to all supported job kinds and ambiguous effects.                                                   | Store rollout until verified                                   |
| Q10. Which filesystem projections preserve consumer observations?                 | After the store milestone, [qualify file identity and projection](isomer-design.md#qualifying-filesystem-projections) against execution, retained consumer state, links and delivery drift.                                                                                                          | First materialization of a built program by the general engine |

**Q2 affects the deployment model.** The [one-executable goal](isomer-design.md#one-executable-per-host)
requires offline use with an empty state directory. The [binding contract](isomer-design.md#artifact-identity-and-execution)
also requires evidence for the compiler, its loader dependencies, the
include search, formatting, lint policy and both destinations. A prior
receipt on a writable installation cannot supply all of that evidence.

Keep the ordinary command self-contained. The next experiment needs a
provider that can import a complete toolchain once and attest to a read-only
generation for the lifetime of each action. The provider must keep the
generation intact between calls, refuse corrupt generations and retain an
old generation while a reader uses it. Measure import, steady-state reads
and upgrades separately. Keep validating mutable installations directly.
This option gives the host authority over which installations can use
this optimization. It must remain possible to build offline without
that provider. A second command must verify the provider's identity and
its guarantee for the exact inputs before accepting an earlier result.

If the host cannot supply that guarantee, an alternative is to retain the
verified inputs in an isolated owner for a bounded session. This changes
the lifetime of the trust decision. The first call after each restart has
to pay setup again. Qualify restart, cancellation and cleanup before using
that evidence. Keep both choices outside project manifests and refuse
reuse when neither has evidence.

Use the same [fault cases](isomer-design.md#artifact-identity-and-execution)
for both options. Time a second process after the first exits as well as
repeated requests within one process. Only the former can qualify the
[standalone command](#step-1). Report the cost of acquiring the inputs
separately even if the tested installation already contains them.

## Target ladder

The order below is a proposed progression through real [Universe](../)
workloads. Each row adds a capability or a failure mode. Keep the step
numbers stable and update the current step, evidence and open costs when
a result changes. A package's existing tests provide a control. They do
not qualify [Isomer](../packages/isomer) to take over the work.

```mermaid
flowchart TD
  accTitle: Proposed progression from self-build to device management
  accDescr: The self-build is current. Dashed arrows mark proposed work.
  foundations["0–1 · Model and bindings"] --> current[["2 · Build Isomer itself"]]
  current -.-> consumers["3–7 · Native consumers and generators"]
  consumers -.-> app["8–9 · Build and package Meerkat"]
  app -.-> checks["10–11 · Repository checks and shared builds"]
  checks -.-> device["12–13 · Installation and device setup"]
```

The double border marks the current step. Dashed arrows show proposed
work. A successful experiment on a later step leaves earlier gates in place.

Each adopting project starts with [named targets in its own manifest](isomer-design.md#project-manifests).
[Meerkat](../packages/meerkat/Isomer.ts) can already describe its CLI and
supply its license. Before promoting the CLI to execution, resolve the
product through [SwiftPM](https://www.swift.org/documentation/package-manager/),
verify its toolchain and inputs, then compare the result with an independent
native build. Keep the existing [build](../packages/meerkat/src/Build.ts)
in charge until those checks cover the requested product.

| Step | Target                                                                                                                                        | What the next comparison must establish                                                                                                                                                                                    | State                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---: | --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
|    0 | [Evaluation model](../packages/isomer/src/evaluation.qnt) and [Blood](https://blood-lang.org) [oracle](../packages/isomer/src/evaluate.blood) | Compare answers, demanded edges and publication on an acyclic graph. Exercise cycles, errors and restarts separately in native tests.                                                                                      | [Tree theorem, bounded checks and native examples](#current-evidence) passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
|    1 | [Isomer bindings](../packages/isomer/src/Bindings.ts)                                                                                         | Skip unchanged service and schema emissions independently. Restore prior outputs and share one cold execution per projection with a valid seed. Measure the whole command against direct emission.                         | Reuse tested, [warm wall and CPU targets missed](#step-1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
|    2 | [Isomer native build](../packages/isomer/src/bootstrap.blood) and bindings together                                                           | One typed goal covers the emitter, store archive, library, header, coordinator and generated modules. Bootstrap with both modules absent. Compare with an independent native build.                                        | Separate product and import checks, warm and inventory targets met on ARM64 macOS; Turso 0.9.0-pre.10 MVCC owner ([owner.blood](../packages/isomer/src/owner.blood), `store/owner.db`, normalized BCNF schema `OWNER_FORMAT = 1`, persistent `CheckpointGate`, 72 native Blood tests including [owner_tests.blood](../packages/isomer/src/owner_tests.blood)); production store cutover and delegated native execution approved and active                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
|    3 | [Oxlint](https://oxc.rs/docs/guide/usage/linter) [addon](../packages/oxlint-effect/src/Build.ts)                                              | Separate wrapper edits from native recompilation. Match the clean binary, loader, types and diagnostics in a separately installed consumer.                                                                                | [Isomer.ts](../packages/oxlint-effect/Isomer.ts) added and deterministic plan verified by [UniverseManifests.integration.ts](../packages/isomer/src/UniverseManifests.integration.ts); wrapper reuse and installed types tested on ARM64 macOS; native toolchain authoritative                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
|    4 | [Network filter tests and extension](../packages/meerkat/README.md#check-the-network-filter)                                                  | Ask [SwiftPM](https://www.swift.org/documentation/package-manager/) for membership. Distinguish unrelated edits, implementation changes, public changes and reverts across both products.                                  | [Meerkat Isomer.ts](../packages/meerkat/Isomer.ts) expanded for filter extension, tests and inputs; deterministic plans verified by [UniverseManifests.integration.ts](../packages/isomer/src/UniverseManifests.integration.ts) and [meerkat/Isomer.integration.ts](../packages/meerkat/src/Isomer.integration.ts); profile selection tested on ARM64 macOS; SwiftPM authoritative                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
|    5 | [macos-tcc](../packages/macos-tcc/Package.swift)                                                                                              | Resolve an external dependency and share the core library across a CLI and tests. Check fixture behavior without touching live privacy settings.                                                                           | [Isomer.ts](../packages/macos-tcc/Isomer.ts) added and deterministic plan verified by [UniverseManifests.integration.ts](../packages/isomer/src/UniverseManifests.integration.ts); offline native control on ARM64 macOS; SwiftPM authoritative                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
|    6 | [openapi-blood generator](../packages/openapi-blood/src/Verify.ts)                                                                            | Build a tool as an artifact. Compare its bytes, generated source, inventory and offline behavior with a clean build.                                                                                                       | [Isomer.ts](../packages/openapi-blood/Isomer.ts) added and deterministic plan verified by [UniverseManifests.integration.ts](../packages/isomer/src/UniverseManifests.integration.ts); generated outputs matched, workspace binaries differed; Blood authoritative                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
|    7 | [Antfly SDK](../packages/antfly/SDK.md)                                                                                                       | Track specification, generator, validators, runtime and lock inputs separately. Compile and run an independent offline consumer after mutations.                                                                           | [Isomer.ts](../packages/antfly/Isomer.ts) added and deterministic plan verified by [UniverseManifests.integration.ts](../packages/isomer/src/UniverseManifests.integration.ts); [full delivery and offline replay](#antfly-sdk-installation) tested on ARM64 macOS; native toolchain authoritative                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
|    8 | [Meerkat runtime and tests](../packages/meerkat/src/Build.ts)                                                                                 | Compose [Effect](https://effect.website) declarations, [Cargo](https://doc.rust-lang.org/cargo/) artifacts and [Swift](https://www.swift.org) targets. Verify cross-language propagation, test identities and diagnostics. | [Meerkat Isomer.ts](../packages/meerkat/Isomer.ts) expanded for runtime library, bindings and inputs; deterministic plans verified by [meerkat/Isomer.integration.ts](../packages/meerkat/src/Isomer.integration.ts); [archive linking](#external-static-archives) tested in isolation, full runtime tests open; Cargo and SwiftPM authoritative                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
|    9 | [Meerkat app and archive](../packages/meerkat/Tools/Bundler/Bundler.swift)                                                                    | Compare complete unsigned bundles on compatible hosts, including paths, modes, links and resources. Verify the bundled CLI.                                                                                                | [Meerkat Isomer.ts](../packages/meerkat/Isomer.ts) expanded for app executable, bundle inputs and metadata; deterministic plans verified by [meerkat/Isomer.integration.ts](../packages/meerkat/src/Isomer.integration.ts); release reproducibility blocked; SwiftPM and bundler authoritative                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
|   10 | [Universe CLI](../apps/cli-universe), [repository policy](../packages/repository-policy) and [hooks](../.config/hk.pkl)                       | Reconcile every decision with the independent full gate. Inject missing evidence and prove the affected checks run.                                                                                                        | [Checks.ts](../packages/isomer/src/Checks.ts) `selectChecks` verifies content/tool/config digests and passing evidence (never path-only hashes), conformance-checked against `.config/hk.pkl` step names, with full-gate reconciliation and missing-evidence forced-run tests passing; live [hk](../.config/hk.pkl) replacement held for approval                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
|   11 | Shared builds on two hosts                                                                                                                    | Deduplicate eligible work across machines. Test incompatible workers, lost owners, corrupt transfers and recovery. Compare against local execution including transport.                                                    | [Remote.ts](../packages/isomer/src/Remote.ts) multi-host worker compatibility, epoch fencing, SHA-256 transfer verification, cohort deduplication and local-vs-shared transport scorecard implemented and unit-tested; live cross-host daemon scheduling open                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
|   12 | [Tools](../packages/cli-tools), [dotfiles](../packages/xdg) and app activation                                                                | In disposable destinations, verify install, upgrade, rollback and recovery. Preserve user data and collect only unreferenced artifacts.                                                                                    | [Activation.ts](../packages/isomer/src/Activation.ts) transactional generation install, zero-mutation repeat, upgrade, rollback, drift refusal preserving user data, interrupted recovery and GC verified in disposable destinations ([Activation.integration.ts](../packages/isomer/src/Activation.integration.ts))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
|   13 | [Generic device](../apps/device-macos), then [user](../apps/user-gkze) and [device](../apps/device-zeus) composition                          | Compare a fresh setup and existing machine state against [mise](https://mise.jdx.dev). A second evaluation must make zero unnecessary mutations.                                                                           | [Composition.ts](../packages/isomer/src/Composition.ts) deterministic composition of [device-macos](../apps/device-macos), [user-gkze](../apps/user-gkze) (through `device-zeus`'s `conf.d/user` link) and [device-zeus](../apps/device-zeus) verified by 5 person-neutral fixture tests ([Composition.integration.ts](../packages/isomer/src/Composition.integration.ts)) and 3 real-device tests in `apps/cli-universe` ([IsomerComposition.integration.ts](../apps/cli-universe/src/IsomerComposition.integration.ts)) in disposable destinations with order-independence, zero-mutation second evaluation, collision rejection, drift refusal and package-escape refusal; `materializeDevicePlan` fails closed by default on unsupported mise dotfile modes rather than fabricating placeholder content; live mise parity for templates/merge and live `$HOME` switchover held for approval |

Step 2 is the architectural checkpoint. [Effect](https://effect.website)
requests a goal and controls activation. The [Blood bootstrap](../packages/isomer/src/bootstrap.blood)
asks the native toolchains for their products. The [projection cache](../packages/isomer/src/projection.blood)
and [rule evaluator](../packages/isomer/src/reuse.blood) now share
the [relational MVCC owner](../packages/isomer/src/owner.blood).
They still validate different evidence. The bootstrap must work before
either exists. It can reuse the library and coordinator separately under a conservative
[workspace contract](../packages/isomer/internals.md#when-blood-runs).
It has no general native dependency graph yet.

Run cross-host controls as soon as a target permits them. Running tests
on two machines alone gives no evidence of distributed scheduling. At
step 9, keep [compiling icons from source](../packages/meerkat) and
include both `Assets.car` and `AppIcon.icns` in byte comparisons. Keep
the current build and deployment authorities until their replacements
meet the applicable gates. A benchmark never grants permission to deploy.

### Acceptance gates across steps

The [ownership decisions](isomer-design.md#choose-ownership-independently)
apply independently at each step. These comparisons remain open until the
corresponding provider passes them. They do not promote the ladder.

| Steps | Next comparison                                                                                                                                                  | Evidence required before expanding ownership                                                                                                                                                                 |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1–2   | Select an immutable project and toolchain for one action. Replace the compiler or an optional include without changing its path.                                 | Validate the entire closure, configuration, policy and destinations. Charge preparation separately and include ongoing identity checks in every timed request. Preserve the binding and native work budgets. |
| 3–7   | Demand two package outputs independently, then compose conflicting toolchains and replay [portable pins](isomer-design.md#portable-resolution) with empty state. | Native and replacement resolutions agree for consumers. No accidental unification, implicit refresh, network use or writes.                                                                                  |
| 8–11  | Share a temporary service, cancel one client and kill its owner. Lose a reply after an external mutation.                                                        | Model readiness, lease release, fencing and ambiguous outcomes. Inject the same faults against the live provider. Protect outstanding work during collection.                                                |
| 12–13 | [Activate a generation](isomer-design.md#installation-and-live-services) and interrupt an upgrade before and after the switch.                                   | Compare full runtime closures, recover live health and preserve data. Demonstrate rollback or stop safely on incompatible migrations.                                                                        |

For each candidate, check the finite model against a mutation that removes
the relevant guard. Pair that evidence with an independent consumer test.
A model of lease ownership cannot establish that an actual process exited.

**Step-to-milestone correspondence.** The local M5–M10 plan aligns with
this ladder as follows: Steps 3–7 map to M6c-1 (`bun`, including `Goals.invoke`
wiring and `--internal <op>`) followed by M6c-2 (`cargo`, `swift`, `napi`)
after M5b; Steps 8–9 (Meerkat runtime and app) map to M7b plus the M6c-2
native drivers; Step 10 (Universe CLI, repository policy and hooks) maps to
M8; Step 11 (shared builds on two hosts) remains deferred beyond local v1
with [Remote.ts](../packages/isomer/src/Remote.ts) intact; M9 supplies the
provider and pure/merged-dotfile prerequisites, and M10 covers Steps 12–13.
M5a's native Linux x86-64/ARM64 hardware qualification runs in parallel and
does not block these correspondences.

## Scorecard for every step

**Correctness gates every comparison.** Require zero incorrect omissions,
stale edges, invalid publications, unauthorized effects and mismatches with
the independent reference. Check the actual consumer, including failures,
exit status, diagnostics, test identities and deterministic artifact bytes.
Exercise cancellation, interruption and restart where state is shared.
If evidence is incomplete, widen the work and record why. Keep untested
cases open. Never trade a wrong result for speed.

| Measure           | Record on each run                                                                                                 | Direction                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| Granularity       | Smallest changed fact, smallest safe native action, actual units and edges visited at each level                   | Narrow both levels                                              |
| Precision         | Required, selected, missed and excess units, recall, precision and work amplification                              | Zero misses, minimize excess                                    |
| Propagation       | Edges eligible to stop, edges stopped and first downstream leak                                                    | Stop at every unchanged consumed result                         |
| Reuse             | Eligible and actual hits, restored prior results, invocations omitted, native cache hits, builds, tests and writes | Maximize safe omissions and restorations                        |
| Coalescing        | Identical demands, distinct keys, executions per key, waits and retries                                            | One successful execution per concurrent cold key without faults |
| Time and CPU      | End-to-end wall time, total CPU and time in discovery, execution, verification, storage, collection and tracing    | Reduce both against direct execution                            |
| Scale and storage | Unrelated file counts and bytes, bytes read, written, transferred, retained and reclaimed                          | Bound growth for an unchanged dependency set                    |
| Configuration     | Inferred facts by source, handwritten rules, repeated claims, maintenance edits and active setup minutes           | Minimize manual work and duplication                            |
| Coverage          | Eligible targets, supported targets, explained decisions, conservative fallbacks and unknown cases                 | Explain every decision and increase verified coverage           |

Freeze the independently required set **R** and compare it with the
selected set **S**, once for analysis and once for native actions.
Count repeated executions separately. A syntax change can affect one
declaration while the compiler must rebuild a whole module. A parser
such as [Tree-sitter](https://tree-sitter.github.io/tree-sitter/) can locate
the change. Toolchain evidence must justify the smaller action.

- **Recall** is `|R ∩ S| / |R|`. Report every miss, even when pooled recall
  rounds to 100%.
- **Precision** is `|R ∩ S| / |S|`. **Amplification** is `|S| / |R|`.
- For empty **R**, require zero selections. Report counts whenever a
  denominator is zero. An unknown reference remains unknown.
- Count an avoided invocation only if the tool never ran. A tool that
  started and hit its own cache gets separate credit. Restoring bytes
  can avoid a computation while still requiring a write.

### Score one change

Suppose a protocol edit requires only the schema generator. Both
generators produce the right files, but Isomer runs both of them.
At the level of generator invocations, **R** is `{schema}` and **S**
is `{service, schema}`. Recall is 100% (one of one required), precision
is 50% (one of two selected) and amplification is 2×. Counting just
the files that changed on disk would hide the extra invocation.

Now suppose Isomer runs only the service generator. The count looks
ideal, but it selected the wrong work. Recall and precision both drop
to zero. The missing schema invocation disqualifies the run.

## Comparison targets

Carry forward these experimental targets for comparable workloads.
Treat other workloads as new baselines and record the applicable limits
before measuring. Keep the dimensions separate. A point dominates another
only when every applicable cost is known, none gets worse and at least
one improves under comparable conditions.

| Case                                  | Target                                                                                                                                                |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Complete dependency evidence          | 100% recall in every case, precision ≥90% and amplification ≤1.10× per tool at both levels                                                            |
| Unrelated edits                       | Omit ≥80% of independently avoidable invocations per family                                                                                           |
| Warm unchanged or unrelated request   | Wall and CPU upper bounds each ≤0.80× direct                                                                                                          |
| Required edit or revert               | Wall and CPU upper bounds each ≤1.10× direct                                                                                                          |
| Unrelated inventory at 1×, 2× and 10× | Discovery plus verification wall and CPU at 10× each ≤2× the original                                                                                 |
| Eligible distributed request          | Wall upper bound <0.90× local and total CPU upper bound ≤1.10× local in the same case                                                                 |
| Independent adoption                  | At most five handwritten rules and 60 active setup minutes per project. Zero duplicate native relationships or maintenance edits for routine changes. |

## How to report a step

Use three runs for three different questions. The independent build
checks the bytes. A direct run with warm tools supplies the timing
baseline. The incremental run shows what Isomer avoided. The
[qualification test](../packages/isomer/src/Build.integration.ts)
creates its own compiler state. A `--fresh` command can still use warm
toolchain caches.

```mermaid
flowchart TD
  accTitle: Separate the correctness check from the timing comparison
  accDescr: Compare bytes before drawing conclusions from timings.
  inputs["Same source and toolchain"] --> clean["Independent build"]
  inputs --> inc["Incremental build"]
  inputs --> direct["Direct build with warm tools"]
  clean --> same{"All seven outputs match?"}
  inc --> same
  same -->|No| stop["Report the mismatch"]
  same -->|Yes| timing["Compare paired wall and CPU times"]
  direct --> timing
  inc -->|Time and work| timing
```

For the self-build, run these commands from the repository root after
[setup](../README.md#development-setup). The last two commands show one
pair. Measure whole processes separately from the
[internal timers](../packages/isomer/internals.md#read-the-build-metrics).

```sh
mise run isomer:qualify
time bun packages/isomer/src/Bin.ts build -p packages/isomer -c -f -m
time bun packages/isomer/src/Bin.ts build -p packages/isomer -c -m
```

For example, if a direct run takes 800 ms and its partner takes 680 ms,
the paired wall ratio is 680 / 800 = 0.85×. That run saved 120 ms.
One pair cannot establish the [0.80× target](#comparison-targets).

1. Record the step, source digest, host, tools, request, expected work
   and independent reference. Separate cold setup, warm runs and process restarts.
2. Exercise unchanged, unrelated, body, interface, dependency, configuration,
   add, delete, rename and revert cases as applicable. Include concurrent
   demands and invalid evidence. State any exclusions.
3. Warm both paths. Alternate order for 15 paired trials per case and host.
   Keep every observation. Report the median and 95% order-statistic
   interval of the paired ratios. If a bound straddles a limit, repeat
   the cohort once with 31 pairs. Leave unresolved results open.
4. Publish correctness, required versus observed work, costs, evidence
   links, unknowns and the next bottleneck together. Update this page
   on each step change. Keep prior failures visible until retested.

## Current evidence

Keep each result with its workload and verification scope.

The [Lean 4 reference](../packages/isomer/src/Reuse.lean) proves
from-scratch consistency and preservation of valid evidence for tracked
rule trees in a coherent revision. On one ARM64 Mac, the
[coordinator test](../packages/isomer/src/Coordinator.integration.ts)
matched all eight generated cases, including equal answers after
changing selectors. The [proof boundary](../packages/isomer/internals.md#evaluation-contract)
explains why this leaves implementation refinement open.

The [model checks](../packages/isomer/internals.md#model-and-worker-experiments)
cover finite decision rules. The 2,000 seeded runs of 20 steps exercise
the evaluation cache alone. The [native evaluator tests](../packages/isomer/src/evaluate_tests.blood),
[owner tests](../packages/isomer/src/owner_tests.blood) and
[standalone tests](../packages/isomer/src/Standalone.integration.ts) exercise
the implementation separately. Neither establishes a general proof that
the implementation refines the model.

After separating the [domain recipes](isomer-domains.md), each ARM64
macOS worker passed 107 focused TypeScript tests, 47 Blood tests and
20 [model checks](../packages/isomer/src/evaluation.qnt). Seven faulty
copies of the lease model still typechecked. Both hosts caught missing
readiness, incompatible sharing, stale ownership, use without a lease,
premature cleanup, an unknown live state treated as safe and an unsafe
startup retry. These are bounded checks of a proposed policy. No running
service has demonstrated the assumed fencing or authenticated grants.

Earlier on 2026-12-29 both ARM64 macOS workers passed twelve model checks.
The expanded model covers 6,000 restoration decisions, selected slot rotations,
nine archive transitions and 781 binding reply sequences with two exit
outcomes each. The [worker tests](../packages/isomer/src/sandbox_tests.blood)
also checked cancellation after a failed stop signal and loss of the
marker. Both Linux execution requests failed before admission or source
copying on macOS. Native Linux execution remains open.

Six deliberately faulty copies of the model still typechecked. On each
worker the corresponding assertion failed when the copy skipped engine
verification, retained the wrong spare slot, reused the old link directory,
ignored cancellation, accepted replies out of order or ignored a usable
active generation during recovery.

### Step 1

On 2026-12-28 the [binding tests](../packages/isomer/src/Bindings.integration.ts)
checked that moving the header preserved both hits, adding an export
invalidated only the service and changing declarations invalidated only
the schema. A revert restored both. [Concurrent CLI clients](../packages/isomer/src/Generation.integration.ts)
with a valid seed shared one cold execution per emitter.

The [binding comparison](../packages/isomer/README.md#measure-binding-reuse)
used 15 warm pairs per host. Across 30 incremental commands, both
emitters hit every time and no generated file changed. Each ratio below
is the median of incremental divided by direct within each pair. Brackets
show the 95% interval, using ranks 4 and 12 of 15. Keep each host separate.

| Host      | Direct → warm wall (ms) | Paired wall ratio  | Paired CPU ratio   |
| --------- | ----------------------: | ------------------ | ------------------ |
| Argus     |               216 → 315 | 1.47× [1.38, 1.50] | 1.69× [1.62, 1.73] |
| Rocinante |               162 → 297 | 1.82× [1.81, 1.85] | 1.91× [1.87, 1.91] |

These results include process startup and exclude native compilation.
They cover the two emitters. The later self-build trials include the
native work as well.

In a second comparison on December 29 both emitters still hit on every
warm request. The median warm command took 240 ms on Argus and 190 ms on
Rocinante. The corresponding direct commands took 220 and 170 ms. A
separate instrumented copy on Argus spent a median 102 ms locating the
Swift toolchain and about 12 ms parsing and describing the header. The
internal timer covered 158 ms in all. Tool discovery cost more than both
projection lookups combined.

The [header reader](../packages/blood-effect/README.md#build-and-check)
can now use the active workspace's selected toolchain. In 15 alternating
pairs per host on December 29, passing the root instead of looking it up
reduced the median warm binding command from 240 to 130 ms on Argus and
190 to 170 ms on Rocinante. Both arms used the same Clang from Swift 6.4.3.
The timer started after environment activation.

With that selection on **both** arms, direct emissions took 110 and 150 ms
respectively. Warm lookups took 130 and 170 ms. Both projections hit
every time and no outputs changed. Median CPU went from 170 to 180 ms on
Argus and 210 to 230 ms on Rocinante. The standalone binding command
still misses both cost targets.

In a follow-up pilot, a disposable copy allowed two concurrent
[projection requests](../packages/isomer/src/Projection.ts). Each of
15 trials per host timed direct generation, serial reuse and concurrent
reuse, reversing the order on alternate trials. Every warm lookup hit
and no command wrote generated files. Median wall times in that order
were 110, 120 and 120 ms on Argus and 150, 170 and 160 ms on Rocinante.
The corresponding CPU times were 160, 170 and 180 ms and 210, 230 and
230 ms. Against direct generation, concurrent reuse had upper wall and
CPU ratios of 1.09× and 1.20× on Argus and 1.07× and 1.10× on Rocinante.
Keep serial emission. Overlap alone missed both 0.80× targets and would
require separate checks for failure ordering.

In a separate diagnostic copy, tracing 15 pairs on each host isolated
the extra cost. On Argus and Rocinante respectively, median time inside
the emission step was 5.6 and 6.9 ms for direct generation and 18.9 and
25.8 ms for reuse. The two engine requests alone accounted for about
15 and 21 ms. Checking the generation certificate took 1.4 and 1.8 ms.
The common command overhead is also material. About 70 and 96 ms fell
outside the internal timer, including process startup and shutdown.

The [warm comparison](../packages/isomer/src/Warm.integration.ts) now
uses the same [measurement code](../packages/isomer/src/BuildMeasurement.ts)
as the edit and revert trials. The initial uninstrumented run on December 29
used 15 pairs per workload and host. Times are medians in milliseconds.
Ratios are the upper bounds for paired incremental cost divided by direct cost.
Both limits are 0.80×. The binding and self-build results qualify separately.

| Workload   | Worker    | Wall direct → incremental | CPU direct → incremental | Upper wall | Upper CPU |
| ---------- | --------- | ------------------------: | -----------------------: | ---------: | --------: |
| Bindings   | Argus     |                 110 → 120 |                160 → 170 |     1.091× |    1.133× |
| Bindings   | Rocinante |                 140 → 170 |                200 → 230 |     1.214× |    1.150× |
| Self-build | Argus     |                 840 → 570 |                890 → 680 |     0.690× |    0.775× |
| Self-build | Rocinante |               1,000 → 690 |              1,050 → 820 |     0.697× |    0.781× |

We then replaced three engine launches with [one ordered session](../packages/isomer/src/Projection.ts).
In 31 alternating pairs per worker, the previous client and engine took
130 ms on Argus and 170 ms on Rocinante. The new pair took 120 and 160 ms.
Median CPU fell from 190 to 180 ms and from 230 to 210 ms respectively.
Each revision used its own generated schema. Every request reused both
projections and left both destinations unchanged.

The separate [warm comparisons](../packages/isomer/README.md#measure-binding-reuse)
below used direct generation from the same revision as the session.
Both paths ran the same compiler, formatter, linter and file checks.
The upper paired ratios still exceed 0.80× for bindings. The self-build
met both targets and passed the [independent comparison](../packages/isomer/src/Build.integration.ts).

| Workload   | Worker    | Pairs | Wall direct → incremental (ms) | CPU direct → incremental (ms) | Upper wall | Upper CPU |
| ---------- | --------- | ----: | -----------------------------: | ----------------------------: | ---------: | --------: |
| Bindings   | Argus     |    31 |                      110 → 120 |                     170 → 170 |     1.091× |    1.000× |
| Bindings   | Rocinante |    31 |                      150 → 160 |                     210 → 210 |     1.067× |    1.050× |
| Self-build | Argus     |    15 |                      850 → 560 |                     880 → 670 |     0.659× |    0.761× |
| Self-build | Rocinante |    15 |                    1,000 → 680 |                   1,050 → 810 |     0.689× |    0.774× |

The [binding tests](../packages/isomer/src/Bindings.integration.ts)
and [generation tests](../packages/isomer/src/Generation.integration.ts)
cover rejected requests, concurrent misses, receipt damage, restoration
and oversized frames. The [session tests](../packages/isomer/src/Projection.integration.ts)
cover ordering, truncation, extra replies, failed exits, timeouts and
interruption.

After moving recipes out of the planner we repeated 15 alternating
pairs per host and workload. Upper wall and CPU ratios were 0.663×
and 0.764× on Argus and 0.689× and 0.778× on Rocinante for self-build.
For bindings they were 1.083× and 1.056× on Argus and 1.067× and
1.045× on Rocinante. Both projections hit. Median wall time still went
from 120 to 130 ms and 160 to 170 ms respectively. The 0.80× gate
remains open for standalone checks.

The [worker](../packages/isomer/src/projection.blood) now advertises the
request limit before either emission. An input that cannot fit goes
directly to the generator. The [reader model](../packages/isomer/src/evaluation.qnt)
checked all nine combinations of two requests sent to the worker or
handled locally with success or failure. Across 781 reply streams and
both exit outcomes that gives 14,058 cases. Both hosts rejected four
faults that counted local work as a reply, ignored a failed fallback,
accepted a wrong index or disregarded the exit status.

In a diagnostic engine we replayed the service and schema requests
31 times each after warming both entries. Per request the median
executable digest took 0.92–0.94 ms on Argus and 1.20 ms on Rocinante.
The median interval from entering the resolver through the stamped
store read was 0.42–0.44 ms and 0.64–0.66 ms respectively. This excludes
process startup and communication. Keep both identity and integrity
checks. Removing even the full lookup would save little of the command.

Keeping the [client](../packages/isomer/src/Client.ts) loaded for 31
alternating pairs reduced absolute times. Direct and cached calls took
22.5 and 25.2 ms on Argus and 29.8 and 35.7 ms on Rocinante. These
wall times exclude CLI startup. They do not score the command.

In 15 separate instrumented pairs per worker, the session spent 13.3
and 18.5 ms inspecting the header, 9.8 and 13.7 ms obtaining both
emissions and 5.0 and 6.9 ms validating the candidates. Direct emission
alone took 5.3 and 6.7 ms. A digest of the main header cannot replace
the compiler observation. Adding an optional include changed the exports
without editing that header. Changing a macro in the include back to zero
restored the prior service output. The schema stayed reusable throughout.

**How much can faster emission save?** We recorded the raw declarations
and both unformatted answers for one fixed request in a disposable copy.
The experimental client returned those constants without checking the
generation certificate, launching the engine or querying the store.
It still took the generation lock, inspected the header with Clang,
formatted and linted both files and compared their bytes. The direct arm
ran the original CLI. The experiment intentionally lacks the evidence
required for reuse and cannot serve a changed input.

| Worker    | Wall direct → fixed answers (ms) | CPU direct → fixed answers (ms) | Upper wall | Upper CPU |
| --------- | -------------------------------: | ------------------------------: | ---------: | --------: |
| Argus     |                        110 → 100 |                       160 → 150 |     0.909× |    0.938× |
| Rocinante |                        150 → 130 |                       200 → 190 |     0.929× |    0.905× |

Even this optimistic control missed both targets on both hosts over
31 alternating pairs. Spending less time in the cache alone is unlikely
to close the gap. Any proposal to reuse compiler observations would need
to account for include search, missing paths and toolchain changes.
Any proposal to reuse validation would need to cover the destination,
formatter, linter and effective configuration. Both changes would need
independent qualification against the direct command.

### Step 2

The [self-build](../packages/isomer/src/Build.ts) has two separate
correctness checks. [Independent qualification](../packages/isomer/src/Build.integration.ts)
replays the tools in fresh build directories. [Integration](../mise.toml)
also tests the generated API, the rule coordinator and per-module reuse.
Successful comparisons cover one pinned toolchain and workspace snapshot.

Two comparisons initially failed. The store archive embedded a timestamp.
Setting `SOURCE_DATE_EPOCH=0` made it reproducible. After source edits, the
same archive still produced different library and coordinator bytes with
a warm Blood compiler database. [Isolating compiler history](../packages/isomer/src/bootstrap.blood)
restored agreement. The workspace affects the binaries, so a smaller fixture
cannot serve as the binary reference for the full workspace.

In disposable builds on both hosts, removing the generated modules forced
direct bootstrap. A missing active library also recovered directly. A stale
module failed checking before activation. Two simultaneous full requests
serialized. They still invoked both toolchains. With a previous engine
running, an edit to its idle timeout preserved both projection hits and
changed the engine. The client rejected the old answer, evaluated locally
and then used a separate cold record with the new owner. Reverting restored
the original seven products and prior record. These fault and mutation
trials used the two-package Blood workspace. The full workspace has a
separate clean comparison.

On 2026-12-28, all seven products matched independent rebuilds and matched
across Argus and Rocinante. Both hosts passed the Blood workspace check,
the frozen package check, 22 uncached Blood tests, 39 [Bun](https://bun.sh)
tests, the separate rebuild test, three [Rust](https://www.rust-lang.org)
tests and four [Quint](https://quint-lang.org) checks including 2,000
simulations. These are scoped checks on the [pinned tools](../mise.toml)
with Blood 0.0.20, Rust 1.100.1 and Bun 1.5.0.

The measured source digest was
`70e1adf01cbb4654a4fec4c59d87dc5e64bd3996df7eec496a28519a36ded6e9`
on all three machines. This SHA-256 covers sorted file checksums for the
Blood workspace sources, manifests and lock, both packages and the generator
fixture, the addon interface and selected root build and lint inputs.
It identifies the test snapshot only. It cannot authorize a cache hit.

With dependencies installed, one cold build per host started without the
Isomer build directory, Cargo intermediates or either generated module.
Argus took 87.18 s and Rocinante took 122.33 s. Both regenerated the same
seven products. The first incremental request populated the store and the
second reused both projections. Neither changed the active products. The
compiler directory occupied 102 MiB per host for this one input snapshot.

We timed the [CLI](../packages/isomer/src/Cli.ts) with `--check --metrics`
and added `--fresh` for the direct control. Both paths start a new process.
In this first comparison both paths ran the same warm native toolchains.
Only binding emission changed. The separate clean rebuild does not enter the
timings. Each row uses 15 alternating pairs and the same ranks as step 1.

| Host      | Goal          | Direct → warm wall (ms) | Paired wall ratio  | Paired CPU ratio   |
| --------- | ------------- | ----------------------: | ------------------ | ------------------ |
| Argus     | Full build    |               874 → 933 | 1.07× [1.06, 1.09] | 1.11× [1.11, 1.12] |
| Rocinante | Full build    |             948 → 1,019 | 1.08× [1.07, 1.08] | 1.11× [1.10, 1.12] |
| Argus     | Bindings only |               220 → 276 | 1.24× [1.22, 1.30] | 1.36× [1.35, 1.38] |
| Rocinante | Bindings only |               171 → 244 | 1.43× [1.42, 1.45] | 1.52× [1.46, 1.57] |

**The unchanged cost target remains open.** All 120 eligible projections
hit across 60 incremental commands. Neither path rewrote a generated file
or switched the active native directory. Both still wrote private build
state. The median native phase alone took 639 ms on Argus and 775 ms on
Rocinante for the incremental build. Each full request ran Cargo and two
Blood builds. Concurrent full requests repeated those commands.

### Native reuse

On 2026-12-28, we repeated the full build comparison at source digest
`4beb939482b29043573ce9c72eb918696531e11391ff41a3e4ece95777ad25ed`.
The digest now also covers the installed lint addon. Both paths used
the optimized Blood driver. The direct path forced both Blood builds
and both emissions, with warm toolchain caches. Each host ran 15
alternating pairs. Intervals use ranks 4 and 12. This control changed
since the first comparison, so compare within each pair.

The [qualification test](../packages/isomer/src/Build.integration.ts)
discarded the native receipt and raced two CLI processes. On each host
one compiled and one reused the result. Neither activated a new generation.
All seven products matched the independent rebuild and the other host.
In a separate control on both hosts, a workspace check before compilation
also preserved the library, header and engine bytes when we held output
names and build order fixed.

| Host      | Direct → warm wall (ms) | Paired wall ratio     | Direct → warm CPU (ms) | Paired CPU ratio      |
| --------- | ----------------------: | --------------------- | ---------------------: | --------------------- |
| Argus     |               818 → 673 | 0.827× [0.819, 0.836] |              830 → 740 | 0.892× [0.881, 0.892] |
| Rocinante |               889 → 747 | 0.839× [0.831, 0.842] |              950 → 850 | 0.895× [0.885, 0.896] |

All 30 warm calls omitted both Blood builds and both emissions, with
zero generated writes or activations. The native phase fell from 582
to 387 ms on Argus and from 716 to 501 ms on Rocinante. Each request
still ran Cargo, validated the workspace and staged products, verified
locked packages offline on a hit and checked both generated modules.
**Neither host reached the 0.80× wall and CPU target.**

In disposable workspaces on both Macs, changing a TypeScript file
preserved reuse. Adding Blood source forced compilation. Invalid source
failed without a reusable receipt and reverting restored the original
bytes. Changing the manifest forced compilation on consecutive calls.
An empty competing library with an uppercase extension reached the
linker and failed. Corrupting the receipt or engine and removing the
header each forced repair. Removing compiler history alone preserved
a valid hit. Only one digest directory remained across edits. An unrelated
directory and a symlink with a digest name survived collection.

Killing the Bun parent during compilation left the native writer running.
The successor waited and reused its result without activation. A stale
request failed before writing. These checks cover local process loss.
They do not cover simultaneous loss of every writer or power failure.

### Native inputs

On 2026-12-28, independent builds on both Macs showed why the module
map alone is insufficient. Adding a function in [Antfly](../packages/antfly)
changed the engine and library despite the absence of a mapped edge.
Changing only that function's body preserved the products in this trial.
Keep both changes in the production digest until the compiler can
distinguish them soundly.

We also built each edit in a new compiler database on both workers.
Changing the unknown-command exit code in [main.blood](../packages/isomer/src/main.blood)
changed only the executable. Changing a payload length comparison in
[entry.blood](../packages/isomer/src/entry.blood) changed only the library.
Adding an otherwise unused function to either file changed both linked
images. The header stayed identical throughout. A filename alone cannot
tell the driver which command is safe to skip.

Blood 0.0.20 skipped malformed top-level test files in both the target
and another package. Independent builds matched the baseline engine,
library and header. Moving a valid declaration from a test file into
production changed both native images. The [driver](../packages/isomer/src/bootstrap.blood)
now excludes only the tested names under the exact compiler and layout.
It still inventories directory entries. The test runner still owns tests.

On both hosts, Cargo accepted invalid Rust after restoring the file's
timestamp. In disposable workspaces the revised [self-build](../packages/isomer/src/Build.ts)
rejected preserved-time syntax errors in both local crates. Comment edits
and reverts with restored timestamps recompiled only the changed crate.
All four transitions per host preserved both Blood hits and both projection
hits. Corrupting the emitter dependency file rebuilt only that crate.
A malformed test file preserved production reuse. Renaming it into
production failed. An unrelated production addition and its revert
each switched native products and reused both projections.

These trials cover the two local Rust roots in the audited workspace.
Keep Cargo responsible for the transitive graph, flags and external
dependencies. A root without recognized evidence requires a clean
compilation. This does not qualify arbitrary build scripts, external
input discovery or shared Cargo caches.

The final snapshot digest on all three machines was
`f37c750c8bf6c1e91359fad20486efc61a932b97595e7172740bec6676cb1bda`.
Both [independent rebuilds](../packages/isomer/src/Build.integration.ts)
matched all seven products, including across hosts. Removing each local
receipt independently forced exactly that crate to rebuild. A profile
symlink to the active directory stopped the build before cleanup and
preserved the active emitter. Both hosts passed 25 uncached Blood tests,
39 Bun tests, the separate rebuild test, three Rust tests and four Quint
checks including 2,000 simulations.

We repeated the [native reuse comparison](#native-reuse) with 15 alternating
pairs on each host. The direct control forced both Blood builds and
emissions. All 30 warm requests skipped both builds and both emissions.
Cargo ran in both arms and reported both roots fresh every time. The
driver excluded 46 test files per call. Neither arm activated products or
wrote generated modules. The last two columns show warm medians in ms.
Cargo includes receipt checks. Discovery covers the Blood input plan.

| Host      | Direct → warm wall (ms) | Wall ratio            | Direct → warm CPU (ms) | CPU ratio             | Cargo | Discovery |
| --------- | ----------------------: | --------------------- | ---------------------: | --------------------- | ----: | --------: |
| Argus     |               831 → 686 | 0.826× [0.822, 0.835] |              850 → 750 | 0.882× [0.882, 0.893] |   261 |        58 |
| Rocinante |               892 → 743 | 0.836× [0.829, 0.840] |              960 → 850 | 0.885× [0.875, 0.896] |   311 |        74 |

**The 0.80× wall and CPU target remained open.** Cargo validation was the
largest measured native cost.

### Overlapping requests

We profiled the Cargo command separately on 2026-12-28. The launcher
and version probe took about 16 ms on Argus and 33 ms on Rocinante.
In seven warm runs per mode, locked builds took a median 206 and 243 ms,
respectively. Frozen builds took 208 and 243 ms. The sorted artifact
messages matched. These probes include process startup and exclude the
driver's own receipt checks. Skipping network access alone did little.

The [owner](../packages/isomer/src/Build.ts) now allows a waiting caller
to validate a new Cargo completion. The [driver](../packages/isomer/src/bootstrap.blood)
still checks both local roots. Scope is one checkout with stable inputs
throughout each call. The workspace lock still serializes callers. Sharing
does not bypass the Blood, generation or activation checks.

In disposable checkouts on both hosts, we removed the emitter receipt and
killed the Bun owner while the native writer was rebuilding. The writer
finished a private proposal and left no public completion. Introducing
malformed Cargo configuration before the successor forced a parse failure.
Removing it forced both local crates and Blood products to rebuild.
The active generation stayed unchanged. Use malformed TOML for this probe.
An invalid jobs setting alone can be overridden by `CARGO_BUILD_JOBS`.

We timed two overlapping CLI clients with `build --check --metrics`.
The control gave the two clients distinct values of an otherwise unused
environment variable. The matched case gave them the same value. Wall time
ends when both clients return. CPU includes both processes and their
children. The separate standalone comparison retains the previous
`--fresh` control. Each comparison warms both arms and alternates order.

The source digest was
`f5f8bb2bdbfa31138179d19eac6b325c646360aa6a0c32de83822c3faeb6d97f`.
All seven products matched independent builds and the other host. Both
hosts passed the workspace and frozen checks, 25 uncached Blood tests,
39 Bun tests, three Rust tests and four Quint checks including 2,000
simulations. The separate [qualification](../packages/isomer/src/Build.integration.ts)
also required one shared emitter rebuild, separate validations for
different environments and full native recovery after an abandoned attempt.

On Rocinante the first 15 two-client pairs gave a wall ratio of
0.799× [0.797, 0.802] and a CPU ratio of 0.834× [0.831, 0.844].
The wall interval crossed 0.80×, so we repeated that cohort once.
Intervals use ranks 4 and 12 of 15 or 10 and 22 of 31. The two-client
ratio measures the effect of sharing within an incremental build.
Only the standalone comparison tests the direct-build target.

| Host      | Workload    | Pairs |   Wall (ms) | Wall ratio            |    CPU (ms) | CPU ratio             |
| --------- | ----------- | ----: | ----------: | --------------------- | ----------: | --------------------- |
| Argus     | Two callers |    15 | 1322 → 1078 | 0.816× [0.801, 0.820] | 1540 → 1310 | 0.850× [0.835, 0.863] |
| Argus     | Standalone  |    15 |   818 → 685 | 0.835× [0.830, 0.846] |   840 → 750 | 0.882× [0.881, 0.893] |
| Rocinante | Two callers |    31 | 1408 → 1126 | 0.799× [0.798, 0.801] | 1730 → 1460 | 0.839× [0.834, 0.844] |
| Rocinante | Standalone  |    15 |   886 → 736 | 0.836× [0.826, 0.841] |   950 → 850 | 0.885× [0.884, 0.895] |

Every matched pair shared exactly one Cargo invocation. No control or
standalone request shared one. All warm requests skipped both Blood
builds and emissions. Neither arm changed the active products or wrote
a generated module. The repeat still straddled 0.80× for two-client
wall time. **The standalone 0.80× wall and CPU target remains open.**

The next cost comparison should isolate the projection worker and
storage overhead. Keep the standalone Cargo validation until there is
sufficient evidence for transitive inputs between distinct requests.
Since this measurement, [managed readers](../packages/isomer/internals.md#evaluation-boundary)
hold a shared lock until worker exit and reject incomplete generations.
Cross-host scheduling remains open.

**Standalone recheck with generated imports and the embedded worker.**
Both hosts independently rebuilt matching executables. The SHA-256 was
`046a0c48c9e9c04792b5f20dfa2d307eb5e5717acc50a7b5dedaec0466136ba1`.
Both rejected a stale schema and a stale host import, then reproduced all
five generated files byte for byte from an empty seed. Each host passed
44 client and integration tests, 41 Blood tests across the engine,
bootstrap and generator, and eight model checks including 2,000 samples.

We warmed both paths, then alternated the order of 15 pairs per host
using the [build measurement procedure](../packages/isomer/internals.md#read-the-build-metrics).
The control was `build --fresh --check --metrics`. Both arms ran Cargo.
Times are medians in seconds. Brackets show ranks 4 and 12 of the paired
ratios. Only the incremental arm skipped both Blood builds and emissions.
Neither arm rewrote the bindings or activated a new generation.

| Host      | Warm / fresh wall | Wall ratio            | Warm / fresh CPU | CPU ratio             |
| --------- | ----------------- | --------------------- | ---------------- | --------------------- |
| Argus     | 1.11 / 1.25       | 0.888× [0.856, 0.936] | 1.20 / 1.29      | 0.930× [0.909, 0.945] |
| Rocinante | 1.26 / 1.40       | 0.894× [0.879, 0.900] | 1.38 / 1.49      | 0.927× [0.920, 0.939] |

The median warm Cargo phase alone took 665 ms and 796 ms respectively.
Both ratios still exceed the 0.80× target on both hosts. This comparison
includes multiple changes since the previous run and cannot attribute
the difference to any one of them.

**SDK discovery and direct projections.** The [driver](../packages/isomer/src/bootstrap.blood)
now takes the SDK manifest from Cargo's artifact stream. The
[client](../packages/isomer/src/Projection.ts) sends each projection
to the matching engine. Both hosts produced the same executable with
SHA-256 `6cea13f4dae7596fdc04dea359f1ffdff54e233df70d16fd5a357e7f7c7b41a5`.
The source digest was
`4b8bff923dd366e0a3a5c0d3c2042d18464849e17e096e821235fb2fd3019f3a`.
It covers the sorted SHA-256 lines for the top-level Isomer source files
and the [recipe](../packages/oxlint-effect/src/Build.ts), its
[tests](../packages/oxlint-effect/src/Build.test.ts) and the
[consumer](../apps/cli-universe/src/Isomer.integration.ts). This identifies
the experiment. The build uses its own dependency evidence.

We repeated the standalone comparison with the same flags and a limit
of three Cargo jobs. Each row reports warm and fresh median seconds,
then the median and interval of the paired ratios. Both initial wall
intervals crossed the limit.

| Host      | Pairs | Warm / fresh wall | Wall ratio            | Warm / fresh CPU | CPU ratio             |
| --------- | ----: | ----------------- | --------------------- | ---------------- | --------------------- |
| Argus     |    15 | 0.75 / 0.94       | 0.798× [0.781, 0.806] | 0.83 / 1.01      | 0.822× [0.820, 0.832] |
| Rocinante |    15 | 0.80 / 1.01       | 0.792× [0.788, 0.808] | 0.89 / 1.10      | 0.817× [0.809, 0.824] |
| Argus     |    31 | 0.75 / 0.94       | 0.798× [0.787, 0.806] | 0.81 / 1.00      | 0.822× [0.814, 0.830] |
| Rocinante |    31 | 0.80 / 1.01       | 0.796× [0.792, 0.800] | 0.89 / 1.10      | 0.818× [0.809, 0.824] |

**This run missed the 0.80× target.** Both CPU intervals and the upper
wall bound on Argus missed it. Every warm run reused both Blood products
and both projections. All standalone runs checked both crates with Cargo.
Neither arm rewrote bindings or activated new products. Median warm time
through bundle generation, Cargo and import checks in the repeat was
362 ms on Argus and 432 ms on Rocinante. That driver measured those
operations together. Removing a dependency check would change the
correctness guarantee.

**Separate import and product checks.** The [driver](../packages/isomer/src/bootstrap.blood)
can now skip generation per Rust service. The header and library form one
Blood operation. The coordinator forms another. Both use the same input
inventory. The [qualification](../packages/isomer/src/Build.integration.ts)
exercises the private candidate directory. It removes a header, substitutes
an engine symlink, removes execute permission and damages individual proofs.
It checks which files survived by retaining hard links. Each repair must
reproduce active bytes without activation.
A separate clean build checks the complete set.

Both ARM64 Macs used three Cargo jobs, Rust 1.100.1, Blood 0.0.20 and
Bun 1.5.0. The source digest under the preceding convention was
`028def0a2aafafe42d061dba70e2799aa324a9d3a86cdc2d0aebbd23c9a9f139`.
We ran the previous and revised drivers separately on each host. Each row
uses 15 alternating pairs after warmup. Times are median seconds. Brackets
give ranks 4 and 12 of the paired ratios.

| Host      | Driver   | Warm / fresh wall | Wall ratio            | Warm / fresh CPU | CPU ratio             |
| --------- | -------- | ----------------- | --------------------- | ---------------- | --------------------- |
| Argus     | Previous | 0.76 / 0.95       | 0.800× [0.787, 0.819] | 0.82 / 1.00      | 0.820× [0.812, 0.822] |
| Argus     | Revised  | 0.67 / 0.94       | 0.710× [0.691, 0.723] | 0.78 / 0.98      | 0.796× [0.778, 0.796] |
| Rocinante | Previous | 0.80 / 1.01       | 0.792× [0.775, 0.800] | 0.89 / 1.10      | 0.815× [0.809, 0.824] |
| Rocinante | Revised  | 0.71 / 1.02       | 0.689× [0.686, 0.700] | 0.87 / 1.11      | 0.784× [0.774, 0.789] |

**Both revised runs met the unchanged-build target.** The CPU margin on
Argus was small, so we repeated 31 pairs on both hosts. Ranks 10 and 22
again stayed within the limit. This leaves required edits, scaling and
other platforms open.

| Host      | Warm / fresh wall | Wall ratio            | Warm / fresh CPU | CPU ratio             |
| --------- | ----------------- | --------------------- | ---------------- | --------------------- |
| Argus     | 0.67 / 0.94       | 0.702× [0.695, 0.713] | 0.77 / 0.98      | 0.788× [0.782, 0.794] |
| Rocinante | 0.71 / 1.02       | 0.696× [0.689, 0.700] | 0.87 / 1.11      | 0.784× [0.784, 0.789] |

All 92 measured warm requests skipped the three import calls, both Blood
builds and both binding emissions. Both arms invoked Cargo and left both
bindings and the active generation unchanged. Ten files, including the
three generated imports, matched across hosts.

An earlier attempt removed every output before invoking Blood. This forced
relinking and increased the direct build to about 4.8 seconds on Argus.
We discarded that comparison. The revised direct build still runs both
commands and leaves verified files available to the compiler.

In another 15 pairs per host, we removed only the imports receipt before
one incremental request in each pair. Both arms skipped both Blood builds
and both projections. Verifying the three services instead of regenerating
them reduced the median import phase from 82 to 2 ms on Argus and from
90 to 3 ms on Rocinante. The full request fell from 0.76 to 0.66 seconds
and from 0.80 to 0.71 seconds respectively. Both arms still ran Cargo.

In a disposable copy, editing and reverting a comment in the
[declaration host](../packages/isomer/src/host.rs) ran exactly one import
generator each time. The [MVCC](../packages/isomer/src/mvcc.blood)
and [worker](../packages/isomer/src/worker.blood) imports were reused.
The generated provenance changed, so the production inventory still
invalidated both Blood products. Neither build activated a new generation.

### Saved generations

The [transition test](../packages/isomer/src/Transitions.integration.ts)
changes the coordinator's unknown-command exit status and then reverts it.
An independent build in an empty Blood store supplies the expected library,
header, executable and status for each state. It shares the fixed Cargo
archive. The [separate qualification](../packages/isomer/src/Build.integration.ts)
also rebuilds the archive. Each timed request runs the CLI from a new process.

In the first 15 pairs on each ARM64 Mac, the two states alternated after
warmup. Each direct request invoked both Blood commands. Each incremental
request restored both products from the inactive slot. The following times
are median seconds with ranks 4 and 12 of the paired ratios in brackets.

| Host      | Operation | Restored / direct wall | Wall ratio            | Restored / direct CPU | CPU ratio             |
| --------- | --------- | ---------------------- | --------------------- | --------------------- | --------------------- |
| Argus     | Edit      | 1.12 / 5.47            | 0.205× [0.196, 0.223] | 0.95 / 21.50          | 0.044× [0.041, 0.045] |
| Argus     | Revert    | 1.08 / 5.50            | 0.196× [0.183, 0.200] | 0.90 / 21.53          | 0.042× [0.040, 0.042] |
| Rocinante | Edit      | 1.12 / 7.51            | 0.148× [0.143, 0.150] | 1.01 / 28.13          | 0.036× [0.035, 0.036] |
| Rocinante | Revert    | 1.08 / 7.53            | 0.143× [0.140, 0.145] | 0.97 / 28.14          | 0.035× [0.034, 0.035] |

To measure an edit that really needs compilation, a third activation
evicted that edit before each timed arm. Reverting still reached the
previous slot. The following 15 pairs per host met the 1.10× limit for
both operations. Only the revert showed a clear saving.

| Host      | Operation    | Incremental / direct wall | Wall ratio            | Incremental / direct CPU | CPU ratio             |
| --------- | ------------ | ------------------------- | --------------------- | ------------------------ | --------------------- |
| Argus     | Evicted edit | 5.54 / 5.50               | 0.991× [0.972, 1.016] | 21.56 / 21.61            | 0.998× [0.995, 1.001] |
| Argus     | Revert       | 1.12 / 5.50               | 0.204× [0.195, 0.213] | 0.94 / 21.63             | 0.043× [0.041, 0.045] |
| Rocinante | Evicted edit | 7.38 / 7.52               | 0.987× [0.972, 1.001] | 28.11 / 28.10            | 0.999× [0.997, 1.001] |
| Rocinante | Revert       | 1.13 / 7.49               | 0.150× [0.149, 0.151] | 1.02 / 28.17             | 0.036× [0.036, 0.037] |

We then compared two incremental builds from separate private copies.
One always replaced the saved executable. The other retained it on a
verified restoration with matching ownership and a single link. Both
checked the bytes at the compiler's output paths. In 15 alternating
pairs, median revert time fell from 1.09 to 0.77 seconds on Argus and
from 1.07 to 0.82 seconds on Rocinante. Most of the difference came after
the native driver returned. This measurement does not isolate the operating
system cost of launching a new executable.

The independent references differed only in engine bytes. This observation
cannot justify skipping the library for a previously unseen source change.
Both native proofs cover all production inputs.

**Independent recovery by product group.** The
[driver](../packages/isomer/src/bootstrap.blood) verifies the existing
candidate first. It can then recover a missing or damaged group from either
slot using matching inputs, arguments, permissions and bytes. A proof for
one group cannot certify its neighbor. The [qualification](../packages/isomer/src/Build.integration.ts)
removes compiler history before mixed repairs and preserves an unrelated
directory. The [transition test](../packages/isomer/src/Transitions.integration.ts)
also replaces a saved engine with one from a different revision.

Each cell gives the upper paired ratio to direct execution, rank 12 of
15 alternating pairs after warmup. Both workers used three Cargo jobs,
Rust 1.100.1, Swift 6.4.3, Blood 0.0.20 and Bun 1.5.0 on ARM64 macOS.
The warm rows use [typed selectors](#planning-checkpoint) before
[named evaluation](#named-evaluation). Repairs and retained edits use the
preceding recovery revision. The eviction trial adds project-root
package support and precedes the typed selectors.
Each comparison held its own revision fixed.

| Request               | Argus wall | Argus CPU | Rocinante wall | Rocinante CPU |
| --------------------- | ---------: | --------: | -------------: | ------------: |
| Warm build            |     0.687× |    0.775× |         0.680× |        0.771× |
| Warm bindings         |     1.091× |    1.059× |         1.067× |        1.048× |
| Missing header        |     0.500× |    0.489× |         0.515× |        0.494× |
| Missing engine        |     0.514× |    0.462× |         0.515× |        0.463× |
| Retained edit         |     0.138× |    0.035× |         0.111× |        0.032× |
| Retained revert       |     0.132× |    0.034× |         0.108× |        0.031× |
| Evicted edit          |     0.992× |    1.004× |         0.999× |        1.006× |
| Revert after eviction |     0.134× |    0.035× |         0.113× |        0.032× |

The 60 incremental repairs reproduced active bytes without activation
or a Blood compiler invocation. Both the edit and the revert reused
saved products when available. After eviction only the engine differed
from the original clean reference, yet both compiler groups ran on each
edit. Counting changed product groups gives one required and two selected
per edit, or 100% recall, 50% precision and 2× amplification. This is a
diagnostic against observed bytes. The full compiler input closure is
still unknown. The [declaration controls](#native-inputs) rule out
dropping whole files from a key based on this example alone.

### Named evaluation

Both ARM64 Macs ran the [named command](../packages/isomer/README.md#evaluate-a-named-goal)
on the same 360-input revision. The [self-build](../packages/isomer/Isomer.ts)
and standalone bindings now use the same export selection path as
[Meerkat](../packages/meerkat/Isomer.ts). The CLI loads the declaration in
both arms. The [independent comparison](../packages/isomer/src/Build.integration.ts)
checked all seven outputs. Each ratio below uses the same alternating
15-pair method as [saved generations](#saved-generations).

| Request         | Argus wall | Argus CPU | Rocinante wall | Rocinante CPU |
| --------------- | ---------: | --------: | -------------: | ------------: |
| Warm build      |     0.663× |    0.761× |         0.686× |        0.779× |
| Warm bindings   |     1.083× |    1.059× |         1.067× |        1.048× |
| Retained edit   |     0.135× |    0.035× |         0.113× |        0.032× |
| Retained revert |     0.126× |    0.034× |         0.109× |        0.031× |

Across 30 retained edits and 30 reverts, each incremental command
restored both groups with no compiler invocation. Both workers checked
the results against clean references and rejected a saved engine from
the wrong revision. These rows do not exercise eviction. The earlier
[eviction trial](#saved-generations) still limits the precision claim.

Median warm build time fell from 840 to 550 ms on Argus and from
1,020 to 690 ms on Rocinante. The median standalone command took
120 ms on Argus and 160 ms on Rocinante in both arms. Both binding
ratios miss the 0.80× target. The [earlier control](#step-1) explains
why faster emission alone is a poor next bet. Qualify compiler observations
and validation independently before skipping either. Cover missing and
shadowed includes, tool and policy changes, and destination drift.

The [CLI tests](../packages/isomer/src/Manifest.integration.ts) check
relocation, helper and alias changes, generated selectors, project-relative
input delivery and refusal of unauthorized code. A separate bootstrap
trial started without native products or generated modules and reproduced
both modules. The restricted interpreter and project-bound bootstrap
remain [explicit limits](isomer-design.md#project-manifests). Extensible
library loading, a fully self-hosted compiler and general native execution
remain open. Keep the [design tests](isomer-design.md#design-tests) and
the [scorecard](#scorecard-for-every-step) together for the next change.

### Graph and admission checks

On the next 360-input revision both ARM64 Macs verified all seven products
against independent builds and each other. The [new admission checks](../packages/isomer/internals.md#load-a-declaration)
reject changed selectors and newly present configuration. They leave
[concurrent revision changes](isomer-design.md#questions-before-widening-reuse)
open. The [coordinator](../packages/isomer/src/Coordinator.integration.ts)
matched fresh ordered evidence across the original five requests, including a
branch switch with an equal answer and a later change to the new file.

The following upper ratios use 15 alternating pairs per worker. They
include the extra manifest reads in both direct and incremental commands.

| Request       | Argus wall | Argus CPU | Rocinante wall | Rocinante CPU |
| ------------- | ---------: | --------: | -------------: | ------------: |
| Warm build    |     0.659× |    0.761× |         0.683× |        0.774× |
| Warm bindings |     1.000× |    1.059× |         1.067× |        1.048× |

The build still meets both budgets. Bindings still miss both. Earlier
transition and eviction results apply to their own revisions. This
change supplies no new basis for skipping Blood compilation.

A separate 31-pair experiment used the same warm realization in a loaded
client. Adding three file checks and an absence check raised median wall
time from 17.16 to 17.77 ms on Argus and from 23.80 to 24.42 ms on
Rocinante. Median paired ratios were 1.032× on each host. Both arms
verified captured source bytes. This measures the additional project
checks only. Keep them even where the receipt is reusable.

A binary directory with two references to the same child at each level
illustrates three different limits. In 15 trials on each host, eight
distinct declarations produced 255 instructions and a successful plan.
Nine produced 511 instructions. The 14,914-byte request fit but the
[planner's full reply](../packages/isomer/src/plan.blood) exceeded the
65,536-byte frame. At 12 declarations the [client](../packages/isomer/src/Declaration.ts)
refused expansion before flattening. The 41-declaration control also
refused before expanding more than two trillion occurrences.

For the 255-instruction case median flattening took 11.5 and 16.9 µs.
Complete client planning took 49.2 and 66.8 ms. These observations do
not identify the dominant cost inside the client. Preserve the
[separate output budgets](../packages/isomer/src/artifact_tests.blood).
Investigate a compact plan view if a real consumer needs larger replies.
Do not deduplicate output paths or assume that quicker flattening alone
will materially accelerate the command.

### Pinned realization and compiler controls

The [named evaluator](../packages/isomer/README.md#evaluate-a-named-goal)
can require a trusted declaration and snapshot pair. Changing a selector
while preserving the job ID failed the old pin. Changing the source
failed before a new job entered the queue and failed again with both
jobs cached. Reverting the change restored the original hit. Both workers
also exercised relocation, an empty state directory and requests close
to the frame limit. The [model](../packages/isomer/src/evaluation.qnt)
checks 729 combinations of expected, captured and rechecked pairs.
Ignoring either part broke the assertion. This assumes the caller has
a trusted revision. The first capture still needs stable inputs.

**A new compiler database can reuse prior work.** On each worker a
separate Blood database reported zero compilations in a repeated
build. The [independent control](../packages/isomer/src/BuildReference.ts)
now isolates each output group and checks the compiler's own profile.
The library compiled 62 units and the engine compiled 79, with no
reported artifact or object hits. All seven products matched. Timed
direct builds retain their normal native caches.

In a disposable copy, changing the final return in
[main.blood](../packages/isomer/src/main.blood) to a string preserved
the library and header and failed engine compilation. Changing just the
exit status changed the engine. Introducing a local variable for that
same status preserved all three outputs. The two compiler invocations
can observe different bodies in the same file. The
[earlier declaration trials](#native-inputs) also show why excluding
that file from the library inputs would be unsound.

**Retained history can give a successful but different answer.** In a
private workspace on each ARM64 Mac, we ran seven states in order. We
kept a separate database for each of the two Blood invocations. After
every state we also compiled both groups in empty databases. We disabled
the daemon and object caches in both arms. Every clean invocation compiled
62 library units or 79 engine units with zero artifact or object hits.
The following counts are the compiler's own, identical on both hosts.

| State                                                     | Retained library / engine units compiled | Retained products differing from clean |
| --------------------------------------------------------- | ---------------------------------------: | -------------------------------------- |
| Initial                                                   |                                  62 / 79 | None                                   |
| Unchanged                                                 |                                    0 / 0 | None                                   |
| Change the exit code                                      |                                    0 / 1 | None                                   |
| Return the original code through a local variable         |                                    0 / 2 | None                                   |
| Restore the entry point and change a library comparison   |                                    1 / 0 | None                                   |
| Restore the library and add a function to the entry point |                                    0 / 0 | Library and engine                     |
| Revert                                                    |                                    0 / 0 | None                                   |

In the declaration row both invocations reported `pending_decl` and
returned the initial linked bytes. The header still agreed. The revert
reported `catalog_mismatch` and happened to agree. Counting compiled
units cannot establish correct reuse. The [driver](../packages/isomer/src/bootstrap.blood)
partitions stores by inventory even on forced builds. The
[transition check](../packages/isomer/src/Transitions.integration.ts)
forces a build after repairing the aliased executable so both compiler
groups have prior history. It then isolates the declaration edit after
timing and compares both the edit and its revert with independent products.

Adding only that function in a second experiment reproduced the stale
library and engine on both hosts. The [bounded model](../packages/isomer/src/evaluation.qnt)
checks 96 combinations of inventory, interruption, revision and retained
stores. Four separate mutations allowed incomplete inputs, accepted an
interrupted store, shared the wrong revision or discarded every store.
All four failed the check. The last case tests preservation of legitimate
reuse. The model assumes a correct cold compiler.

Two diagnostic binding clients measured opposite assumptions about
validation costs. Both used 31 alternating pairs against direct
generation. Checking only the generation stamp gave upper wall and CPU
ratios of 0.667× and 0.778× on Argus and 0.688× and 0.739× on Rocinante.
Also hashing the engine, emitter, Clang, formatter, lint addon and lint
configuration raised them to 1.583× and 1.579× on Argus and 1.625× and
1.727× on Rocinante. Neither control checks the complete compiler
observations and validation policy. Neither qualifies for production.
A reusable validation result needs a trustworthy way to identify those
inputs without reading every tool binary on each command.

The same [Meerkat](../packages/meerkat/Isomer.ts) license revision
issued on Argus ran in an empty state directory on Rocinante and hit on
the next call. Both returned the same artifact and job ID. With a writer
alternating the selector and input over 40 calls per host, Argus accepted
11 calls and Rocinante accepted 10. All 21 returned the trusted result.
The other 59 refused and both queues ended empty. The fraction accepted
depends on timing.

These upper bounds use 15 alternating pairs per host. The measurements
predate a change to display the failure reason and its regression test.
Both workers verified the same product digests after the change.

| Request         | Argus wall | Argus CPU | Rocinante wall | Rocinante CPU |
| --------------- | ---------: | --------: | -------------: | ------------: |
| Warm build      |     0.682× |    0.767× |         0.700× |        0.776× |
| Warm bindings   |     1.083× |    1.056× |         1.063× |        1.048× |
| Retained edit   |     0.134× |    0.035× |         0.114× |        0.032× |
| Retained revert |     0.126× |    0.033× |         0.109× |        0.031× |

The retained edits and reverts restored both compiler groups every
time. The [eviction result](#saved-generations) remains a separate,
earlier comparison. Safe precision on unfamiliar edits is still open.

An offline experiment indexed equal instruction and step pairs by
their ordered child references. The binary example used eight distinct
rows for 255 occurrences. A repeated action example used nine for 14.
Expanding the indices reproduced the complete rows in order, including
every output path. A 127-row example with unique files saved no rows.
These results start from an accepted reply. They leave the live frame
limit and admission budgets unchanged.

### Trusted project trees

The [named command](../packages/isomer/README.md#evaluate-a-named-goal)
can select its first revision from an independently trusted directory
artifact. Tests on both ARM64 Macs agreed with the same files in a fresh
checkout. Missing and corrupt members blocked selection, including unused
siblings on a warm hit. A different valid sibling preserved the job and
revision. A changed selected source failed the old pin before and after
warming the new job. The [model](../packages/isomer/src/evaluation.qnt)
checks 1,458 root, expansion and availability combinations. Omitting
availability, selection or sibling equality separately broke the check.
The model assumes exact identities and an exclusively owned expansion.

We timed the native [tree walker](../packages/isomer/src/tree.blood) in a
new process on a warm filesystem. Each fixture contains 16 MiB in one or
64 files. The initial implementation synced a durable result for a temporary
copy. The revised path creates files exclusively, checks writes and closes,
then compares every file and directory. Both versions verified all objects.
We checked the output against the original directory outside the timer.

| Worker    | Files | Median wall, durable → temporary (ms) | Median CPU, durable → temporary (ms) | Four verification passes, wall / CPU (ms) |
| --------- | ----: | ------------------------------------: | -----------------------------------: | ----------------------------------------: |
| Argus     |     1 |                               40 → 20 |                              10 → 10 |                                   30 / 20 |
| Argus     |    64 |                              720 → 30 |                             150 → 20 |                                   30 / 20 |
| Rocinante |     1 |                               50 → 30 |                              30 → 30 |                                   40 / 30 |
| Rocinante |    64 |                              680 → 40 |                              70 → 30 |                                   40 / 40 |

Each row uses 15 trials after warmup with reversed ordering on alternate
trials. Timer resolution is 10 ms. The last column measures a diagnostic
engine walking the same directory four times without writing. It cannot
serve an evaluation. These measurements exclude the client, initial object
creation, job admission and cleanup. They establish neither a language
comparison nor an end-to-end speedup. Publication still requires durable
writes. The tree covers plain files and directories only. Executable
toolchains, the bootstrap and mutable installations remain separate.

### Toolchain identity costs

At source inventory
`fd076515f7c044dc84d0a9f63c54edc2ef1457dc6a019a648af3272fc946fe2b`
both hosts initially matched all seven products and their independent
controls. The [license](../packages/meerkat/Isomer.ts) had the same
artifact, revision and job on both independent stores. Rocinante used
a fixed copy of the verified client and engine to accept Argus's revision
cold and warm.

During qualification, the Rust installation and registry roots on
Rocinante changed while the compiler version stayed at 1.100.1. An
untimed setup rebuilt the Rust products. The emitter, static archive
and engine changed. The library, header and generated files stayed equal.
Each engine contained 1,088 occurrences of its respective Cargo registry
path prefix. The replacement engine refused the earlier pin with an empty
pending queue. This is direct evidence of embedded paths. Other differences
are possible. Require an isolated relocation comparison before accepting
any normalization. The independent rebuild covered the original generation.

**Relocating the Rust installation.** The next experiment kept the source
inventory fixed. Remapping registry sources made the archive and engine
match again. The emitter still contained the path to the
[Oxc](https://github.com/oxc-project/oxc) checkout. Remapping that root
too made all 242 Rust dependency archives match. The emitter still differed
in 48 bytes across the two hosts, confined to the UUID and signature.
On one host, building from a second Cargo home with the same Rust
installation reproduced its own emitter.

Moving just the Rust standard library changed the same two regions in
a minimal executable. Giving both hosts a common sysroot path reproduced
the same binary. Asking the Darwin linker to omit debug information at
link time (`-Wl,-S`) also gave identical bytes with distinct sysroot
paths. The [build defaults](../packages/isomer/internals.md#when-blood-runs)
apply both source maps and this linker option to the stripped build.
All seven products matched across both hosts with the UUID present and
the emitter signature verified. Keep checking every byte. These results
do not establish equality under arbitrary overrides or a different SDK.

The [offline consumer](../packages/isomer/src/Cargo.integration.ts)
verified both source paths inside a compiled binary and then verified
a caller-supplied replacement. Independent clean builds also reproduced
all seven products at the same checkout location. With the revised
defaults, 15 alternating pairs per worker gave these upper ratios.

| Command               | Argus wall / CPU | Rocinante wall / CPU |
| --------------------- | ---------------: | -------------------: |
| Warm self-build       |  0.671× / 0.764× |      0.706× / 0.773× |
| Standalone bindings   |  1.083× / 1.059× |      1.067× / 1.045× |
| Retained edit         |  0.133× / 0.035× |      0.114× / 0.034× |
| Retained revert       |  0.131× / 0.033× |      0.110× / 0.032× |
| Evicted edit          |  1.002× / 1.002× |      0.997× / 1.003× |
| Revert after eviction |  0.145× / 0.036× |      0.114× / 0.033× |

The [transition trials](../packages/isomer/src/Transitions.integration.ts)
used the same production code. The eviction run added an untimed build
before the declaration test to guarantee prior compiler history. Across
both hosts, all 60 retained changes and all 30 reverts after eviction
recovered both groups. All 30 evicted edits ran both Blood commands.
Only the engine changed in the independent references. That repeats the
[50% precision and 2× amplification](#saved-generations) against changed
products. Elapsed time and CPU met the required-change budget even
though this measure of work exceeded its limit.

**Relocating the checkout is a separate problem.** On each worker we
changed the source directory while keeping the output, compiler database
and cache locations fixed. Each build started with empty compiler state.
The source inventory and Cargo archive matched. Returning to the original
checkout reproduced its engine. Two roots with equal path lengths gave
executables differing at 146 byte positions. The symbol table contained
absolute paths to members of the linked Rust archive. A different path
length changed the layout as well.

The pinned Blood manifest rejected `-Wl,-S`. On Rocinante,
`strip -S` on archive copies gave equal engine bytes across two roots
but also produced 336 duplicate-symbol warnings across the two links.
Discard that approach. The [Swift](https://www.swift.org/) toolchain's
[LLVM object copier](https://llvm.org/docs/CommandGuide/llvm-objcopy.html)
with `--strip-debug` produced equal engines without those warnings.
The archive shrank from 67,584,600 to 61,027,280 bytes.

We repeated that experiment in two checkout paths of different lengths
on each worker. All four builds used identical copier bytes and started
with empty compiler stores. The converted archive, engine, library and
header each matched across all four builds. Both Mach-O signatures
verified in each checkout. The engine schema and header agreed with the
originals. Each checkout passed the 20 [native](../packages/isomer/src/Native.integration.ts)
and [standalone](../packages/isomer/src/Standalone.integration.ts) tests
after checking the generated modules. The first Argus copy needed its
workspace dependencies restored before those consumer tests could run.

Conversion alone took 80–110 ms of wall time across the four samples.
The new engine differs from production. Before adopting it, account for
the copier in the toolchain identity, requalify pins and measure the
complete command in paired trials. The driver still links the original
archive.

The earlier production comparisons used 15 alternating pairs per host. Each cell
reports the upper wall and CPU ratios against direct execution. Rocinante
measured bindings before the move and the warm build after the new setup.

| Command             | Argus wall / CPU | Rocinante wall / CPU |
| ------------------- | ---------------: | -------------------: |
| Warm self-build     |  0.678× / 0.767× |      0.706× / 0.780× |
| Standalone bindings |  1.083× / 1.056× |      1.063× / 1.045× |

In a separate 31-pair diagnostic, a native process read and hashed only
the 272,940,848-byte Clang executable with the [engine's identity function](../packages/isomer/src/projection.blood).
Every digest matched an independent checksum. Median wall time was 130 ms
on Argus and 160 ms on Rocinante, the same as direct binding generation
in those pairs. Median CPU was 120 and 150 ms respectively. Both upper
wall ratios were 1.00×. That leaves no room in the 0.80× wall budget
for a separate whole-compiler scan at every request. The experiment
did not verify headers, validators or other tools. Keep the current
checks until an [immutable toolchain](isomer-design.md#artifact-identity-and-execution)
can establish the complete evidence more cheaply.

**Restricting a binding command.** Both ARM64 Macs used the same compiler.
Freestanding Clang still searched host frameworks. Only Argus listed
`/usr/local/include`. A neighboring `clang.cfg` added a macro and an inherited
`CPATH` could supply a different `stdint.h`. The [header reader](../packages/blood-effect/src/Generate.ts)
now disables driver defaults and standard system includes, sets an empty
`PATH` and passes no other environment. Both hosts listed only Clang's
built-in include tree for angle brackets. Quoted relative includes still
work. This limits implicit search. It cannot confine explicit paths.

A disposable compiler probe using the [macOS sandbox](isomer-design.md#replacing-a-sandbox-backend)
allowed the selected executable, copied built-ins, header directory
and system loader support. We passed the resource directory
explicitly. Both workers reproduced the ordinary export list and refused
an external optional header and dependency-file write with permission
errors. A separate trial selected the include directory explicitly.
Switching selection between admission and execution preserved the prior
reader's result. A new reader saw an additional export. Adding the same
optional header inside the retained directory then changed the old
reader's result too. Removing it restored the earlier bytes. Isolating
a reader cannot prevent other processes from changing the installation.

We also ran the complete [binding command](../packages/isomer/src/Bindings.ts)
in a separate private checkout under a diagnostic macOS profile. It
allowed the runtime, checkout, loader support, ancestor metadata, system
information and the host's [ICU](https://icu.unicode.org/) data. Without that
read permission Bun trapped. Regular file writes were limited to the
projection store and generation lock. With ICU available a cold publication
failed with `Storage` while an existing hit succeeded.
A private [worker temporary directory](../packages/isomer/src/Projection.ts)
under that store allowed cold publication. Neither this full profile nor
the compiler probe is a production sandbox.

On each host, three processes ran direct generation, cold publication and
warm reuse. Both outputs matched throughout. Changing a filename rule,
changing a built-in header to rename an export, or modifying either
destination separately failed the check. Repair restored both hits.
The [lease model](../packages/isomer/internals.md#model-and-worker-experiments)
rejected six changes that weakened reader pinning, authority, integrity,
release or retention. Its assumptions still need an enforcing provider.

Separate timing runs used the ordinary CLI and 15 alternating pairs per
host with the narrower search and private worker directory. The upper
paired ratios were as follows.

| Command             | Argus wall / CPU | Rocinante wall / CPU |
| ------------------- | ---------------: | -------------------: |
| Warm self-build     |  0.675× / 0.764× |      0.696× / 0.778× |
| Standalone bindings |  1.091× / 1.118× |      1.063× / 1.048× |

The [warm budget](#comparison-targets) remains open for standalone
bindings. Keep checking the actual compiler, validators and both outputs.

**Reading an installed generation.** Both ARM64 Macs ran the
[direct binding check](../packages/isomer/internals.md#native-build-reuse)
from a read-only disk image containing the runtime, compiler, built-in
headers, installed dependencies and generated files. Previously even a
shared lock requested write access and failed. With the [reader change](../packages/isomer/src/Generation.ts),
two separate processes each regenerated and compared both modules
without writing either one. A stale schema, an invalid seed, a missing
lock file and a request for exclusive ownership each failed separately.

We then selected a directory on the image as the working directory
and switched the selection link to a second directory with a stale
schema. A normal eject failed while the first directory was in use.
The original check passed, a new reader rejected the stale schema and
eject succeeded after release. Both directories shared one mount.
This exercises reader retention under an ordinary switch only.

On a disposable image, a write through the mount failed. The same
account could still open the backing file for writing. After unlinking
the file, the open descriptor reported zero links and accepted a
one-byte write of the original value. This shows that a writer can
retain access. We did not observe a change to the mounted contents.
Keep the image outside the trust decision until a provider can exclude
such writers and bind a reader to the verified generation.

With the new lock, another 15 alternating pairs per host on ordinary
writable installations gave these upper ratios against direct execution.

| Command             | Argus wall / CPU | Rocinante wall / CPU |
| ------------------- | ---------------: | -------------------: |
| Warm self-build     |  0.694× / 0.772× |      0.693× / 0.776× |
| Standalone bindings |  1.000× / 1.059× |      1.063× / 1.045× |

### Unrelated inventory

We repeated the same warm request at 50, 100 and 500 excluded Blood test
files. At 1× those files totaled 397,112 bytes. Additional files matched
their size distribution. Neither production inputs nor build results
changed. Each of 15 groups alternated the order of the three sizes.
The upper ratio is rank 12 at 10× relative to the matching 1× request.

| Host      | Measurement        | Median wall at 1× / 2× / 10× | Upper wall ratio | Upper CPU ratio |
| --------- | ------------------ | ---------------------------- | ---------------: | --------------: |
| Argus     | Five native cycles | 0.79 / 0.79 / 0.80 s         |            1.026 |           1.027 |
| Rocinante | Five native cycles | 1.02 / 1.02 / 1.02 s         |            1.020 |           1.021 |
| Argus     | Complete CLI       | 0.66 / 0.66 / 0.67 s         |            1.016 |           1.013 |
| Rocinante | Complete CLI       | 0.71 / 0.71 / 0.71 s         |            1.015 |           1.012 |

Both hosts stayed below 2×. A disposable copy of the bootstrap repeated the
native checks five times per process, including local Rust proofs, imports,
Blood discovery, offline package verification and active product comparison.
It used the previously resolved SDK and excluded Cargo execution, completion
validation, collection, projections and activation. The separate CLI trial
ran one whole request per process. These figures cover the excluded test
batch. They say nothing about growth in production inputs or dependency
edges.

### Self-build with the selected compiler

With the same Swift 6.4.3 compiler selected before timing, we repeated the
[complete CLI comparison](../packages/isomer/README.md#build-and-verify)
on December 29. Unchanged builds used 31 alternating pairs. The
[saved generation](#saved-generations) cases used 15 pairs each. An edit
changes the coordinator's exit status. The direct arm runs both Blood
commands with warm compiler state. Separate clean comparisons check
correctness outside the timer.

| Host      | Request              | Direct → incremental wall (s) | Upper wall ratio | Upper CPU ratio |
| --------- | -------------------- | ----------------------------: | ---------------: | --------------: |
| Argus     | Unchanged            |                   0.84 → 0.56 |            0.675 |           0.770 |
| Rocinante | Unchanged            |                   1.00 → 0.69 |            0.697 |           0.781 |
| Argus     | Retained edit        |                   5.30 → 0.70 |            0.138 |           0.035 |
| Rocinante | Retained edit        |                   7.46 → 0.83 |            0.114 |           0.032 |
| Argus     | Revert retained edit |                   5.29 → 0.66 |            0.130 |           0.033 |
| Rocinante | Revert retained edit |                   7.47 → 0.80 |            0.108 |           0.031 |
| Argus     | Evicted edit         |                   5.20 → 5.18 |            1.004 |           1.006 |
| Rocinante | Evicted edit         |                   7.46 → 7.41 |            1.007 |           1.004 |
| Argus     | Revert evicted edit  |                   5.25 → 0.75 |            0.144 |           0.035 |
| Rocinante | Revert evicted edit  |                   7.50 → 0.85 |            0.114 |           0.032 |

The upper ratios use rank 22 of 31 or 12 of 15 within-pair ratios.
Both hosts met the 0.80× unchanged and 1.10× transition limits. The
evicted edit still needs both native builds. In the updated inventory
trial, 50 excluded files totaled 399,951 bytes. At 500 files, both upper
ratios for the complete command stayed below 1.02× on both hosts.
This tests growth in excluded files only.

### Native controls

The [Cargo fixture](../packages/isomer/src/Cargo.integration.ts)
verified the exact rebuilt artifacts and compared four outputs in seven
trials on each host. The [Swift fixture](../packages/isomer/src/Swift.integration.ts)
ran eight trials on Swift 6.4.3. A body edit recompiled one primary file.
Changing a default argument reached its caller too. Adding and removing
an overload changed the executable output from 1 to 99 and back. The
[ownership contract](isomer-incrementality.md#choose-ownership-per-dependency)
explains why these controls leave native job selection with the drivers.

### External static archives

The [Swift link test](../packages/isomer/src/SwiftLink.integration.ts)
separates a change to a linked library from a change to the compiled
interface. It requests the same Swift executable four times. A fresh build
must return 1, 1, 2 and 1. Both archives have the same size and modification
time. Replacing one file in place left the original executable returning
1 on the third request. Using the directory from each verified Isomer
receipt let SwiftPM relink on each change without recompiling the caller.
The unchanged repeat required no link.

A separate ARM64 macOS experiment used the [Meerkat runtime](../packages/meerkat/src/RuntimeBuild.ts)
and the two corresponding targets in its [manifest](../packages/meerkat/Package.swift).
The probe read the generated declarations and three limits through
[UniFFI](https://mozilla.github.io/uniffi-rs/). It changed one comment
after generation, then restored the original input. The ordinary Cargo
output caused SwiftPM to relink. Restoring an equal-sized archive with a
fixed timestamp at one path left the old declarations in the executable.
Starting a second consumer on the edit showed the same failure in reverse.

Changing only the library search directory by verified content produced
the same answers as fresh Swift links and preserved the caller compilation.
Each fresh link comparison used that state's release archive, with Swift
in debug mode. A separate Cargo comparison rebuilt one of 1,436 recorded
artifacts on the declaration edit, none on repeat and one on revert.
The empty target rebuilt all 1,436. Both results returned the same
declarations. Their archive hashes differed.

### Release probe

Two independent release builds of the runtime at the same paths differed
in one of 3,727 archive member payloads on the two ARM64 Macs. The
[Deno](https://deno.com/) snapshot object differed. Rebuilding the snapshot
package on one host at the same location reproduced that variation. The
complete snapshot bytes occurred in the release probe executables as well.
Changing the Cargo output directory also changed paths embedded in a
[Cranelift](https://cranelift.dev/) object.

With one verified runtime archive and the same directory layout on
both hosts, the small release executable and its debug information file
matched byte for byte. Moving the sources broke that match. Keeping
the same absolute paths for the archive and SwiftPM scratch on each host
and passing `-debug-prefix-map` to the Swift compiler restored matching
executables. The debug files still contained host paths and differed.
Both passed structural verification. Debug map warnings remain open.

Keep the archive digest, toolchain and path assumptions explicit. Check
each output separately, including debug information if requested. This
experiment leaves the full [app bundle](../packages/meerkat/Tools/Bundler/Bundler.swift)
and a reproducible source build open.

### Filter profiles

The [filter test](../packages/meerkat/src/Filter.integration.ts)
exercised separate SwiftPM profiles on both Macs. In the first nine-state
matrix, a test edit and its revert changed an observable test marker and
left the extension alone. Adding and removing a test changed the IDs.
Adding a library declaration reached both products. A function body edit
changed the linked text while the public interface stayed equal. Each
host passed 207 assertions against independent scratch builds.

The first full text comparison on Rocinante failed with different scratch
path lengths. Two separate roots of equal length reproduced the same
machine code. Keep that constraint for this check. The comparison covers
the text section, library interface, test IDs and markers. It excludes
other executable sections, signing and build diagnostic equivalence.
The extension preflight reported a Sendable capture warning in
[FilterDataProvider](../packages/meerkat/Sources/MeerkatNetworkFilterExtension/FilterDataProvider.swift).
The fixture never installs or launches the extension.

The 12-state extension of this test ran on both hosts. Each run included
24 independent clean builds. The fixture requested nine test builds and six extension
builds. It skipped the other nine requests. Dropping extension evidence
required asking SwiftPM again. The driver reported no compilation, module
emission or link in that case. A test edit compiled just the changed file.
A private body edit changed the observed value from 1 to 2. Reverting
changed it back. Each profile recompiled the probe and relinked without
changing the public interface. The trace counts completed SwiftPM events.
The traces on each host recorded 49 compilation events for the tests and
25 for the extension, with 14 and 10 links respectively. These observations
do not establish a minimum for source additions and removals.

### Swift dependencies shared between products

On both hosts, the [native control](../packages/isomer/src/Privacy.integration.ts)
compared six states of a private package with independent scratch builds.
The CLI and selected tests shared one scratch directory per arm and used
the [locked revision](../packages/macos-tcc/Package.resolved) offline.
The unchanged pair produced no compiler or linker events. Editing and
reverting the test compiled just that file and relinked the tests. Changing
the core implementation compiled one file and reached both consumers.
The suite needed only a link after the CLI build. We checked CLI help
and selected tests using a fake pane. No privacy command ran.

### External package installation

On each Mac the
[Oxlint recipe](../packages/oxlint-effect/src/Build.ts) matched the
native addon, generated loader, declarations and diagnostics against
an independent Cargo target directory. The [consumer test](../apps/cli-universe/src/Isomer.integration.ts)
used Isomer to snapshot and install the bundle, replayed the request
and compared every installed file with the source package. A separate
process imported the installed package and reproduced the diagnostics.
A second trial on both hosts imported and typechecked the package from a
disposable external consumer. The wrapper gained an export. Its installed
identity changed, the consumer saw the new export and the native binary,
loader, generated declarations and diagnostics stayed equal. The test
checked the files both when installation returned and after replay.

Cargo reported 227 nonfresh compiler artifacts for the cold candidate and
each independent clean build. It reported zero after the wrapper edit.
The build still invoked Cargo and the binding tools on the trusted host.
This establishes reuse inside the driver and correct installation. It
does not establish omission of the driver, compiler isolation or a
performance bound. On both Macs a [separate mutation test](../packages/oxlint-effect/src/Build.integration.ts)
changed the native source. Cargo rebuilt the addon, the binary digest
changed and the generated declaration reflected the edit. The next
unchanged build recompiled zero artifacts and matched a fresh build.

Use `mise run isomer:shadow` to compare [pre-build decisions](../apps/cli-universe/src/IsomerShadow.integration.ts)
with real owner builds in a disposable workspace. The
[consumer declaration](../apps/cli-universe/src/IsomerNative.ts) supplies
the native step and tracks the wrapper separately. Isomer's
[`Observation.ts#predict`](../packages/isomer/src/Observation.ts) hashes
the declared native sources, the owner's selected environment and the tool
entry points. Record its source digest alongside the declaration and test
driver for every comparison. A predicted skip
requires the previous native inputs and both copies of the output to
match. The test still runs the owner, counts immediate child starts and
checks the completed Cargo build, generated interfaces, addon and
diagnostics. A warm Cargo invocation still counts as a launch.

Compare a prediction with two separate questions. Did Cargo rebuild
anything? Did a downstream consumer need new bytes? A damaged loader can
need repair even when Cargo has no work. A comment can require compilation
without changing delivery. Record extra selections on empty required sets
even when every assertion passes. The fixture does not capture everything
a build script, tool launcher or compiler can read. No prediction grants
permission to skip work in setup.

The two-week trial began on 2026-12-29 with a deadline of 2027-01-12. Use
Cargo's own no-op in the same workspace as the baseline. Require a
completed, fresh addon with zero rebuilt Cargo artifacts. Alternate 15
pairs of fresh processes and apply the [paired bounds](#how-to-report-a-step)
separately to wall and CPU time. A wrong skip on the frozen observations
or a decision above 0.80× of Cargo's no-op stops the trial at this
granularity. Keep the owner in charge. Review the result before considering
another unit. Delegated native execution needs separate approval.

**Stopped on 2026-12-29.** The frozen
[Isomer predictor](../packages/isomer/src/Observation.ts) at SHA-256
`1cbe540019124e77d48e34e72928b50ddbc5bb24a53c35451974a40857c3254f`
used the [native declaration](../apps/cli-universe/src/IsomerNative.ts)
at `4e4e303d164cbb1f5eb4a1a5960291ab90af44291aff37556d7b917c9cd14f3d`.
It predicted a skip after a real input changed. Keep Cargo responsible for
the build. No native launch was suppressed.

In the main test on each Mac, Cargo rebuilt at least one artifact on
7 of 14 completed transitions. The predictor selected all 7 and 4 others.
Three repaired damaged, linked or missing files. Changing the job count
required no repair. Two clean builds per host matched their respective
candidate binaries, interfaces and diagnostics. These controls alone
would have missed the failure.

The separate counterexample moved the string literal in the test's
`include!("message.rs")` case one directory above `src` and used
`include!("../message.rs")`. Run the owner once, save the verified native
output and repeat unchanged. Then edit just the included literal from
`"invalid Oxlint config: {}"` to `"different Oxlint config: {}"`.
The previous key and both output copies still matched. Cargo rebuilt
one artifact and produced a different binary. Neither the generated
interfaces nor the sampled diagnostics changed. Adding this filename to
the declaration would leave the general dependency problem open.

The separate timing control used Cargo's release command for
`aarch64-apple-darwin` with the lockfile and JSON diagnostics. Each
measured Cargo process reported 227 fresh artifacts. The decision ran
in a fresh [Bun](https://bun.sh/) process with a verified prior result.
Both arms used the same workspace and target. The ratios below include
process startup and exclude priming, installation and the outer recipe.

| Host      | Pairs | Wall ratio            | CPU ratio             |
| --------- | ----: | --------------------- | --------------------- |
| Argus     |    15 | 0.789× [0.737, 0.789] | 1.211× [1.211, 1.263] |
| Rocinante |    15 | 0.909× [0.909, 0.955] | 1.476× [1.429, 1.476] |

Both CPU intervals exceeded the 0.80× limit. Rocinante also missed
the wall limit. These numbers came from the original separate timing
experiment. The shadow task now also runs the outside-input control
and [paired measurements](../apps/cli-universe/src/IsomerTiming.ts).
Each pair compares Cargo with a [fresh decision process](../apps/cli-universe/src/IsomerDecision.ts).
The negative control passes when it reproduces the wrong skip and the
owner proves the binary changed. This exception requires both recorded
source digests. Changing either source requires selecting the edit.

**Review trigger met.** The first [store experiment](#storage-and-worker-experiments)
passed the agreed checks on both ARM64 Macs.

1. Two clients reach one owner. Their writers use separate connections
   and overlap under `BEGIN CONCURRENT`.
2. Both claim the same destination. Exactly one wins. The other detects
   the conflict and rechecks the claim against a fresh snapshot.
3. Kill the owner after it acknowledges the winning result. Restart it
   and verify the claim, value and ordered read trace against the originals.

Recovering an ordered trace proves nothing about omitted inputs. The
[package predictor is retired](decisions.md#cargo-decides-native-package-freshness-2026-12-29).
Keep the shadow task as a measurement control only. A dependency list
from the previous compilation cannot establish what an unobserved
build script or newly selected branch will read. Keep Cargo authoritative.
Before [step 5](isomer-reuse.md), test whether a closed transform that
returns an unchanged value lets downstream consumers avoid work. Any
proposal to delegate native execution still needs separate approval.

### Generator installation

On both ARM64 Macs, the [owner's check](../packages/openapi-blood/src/Verify.ts)
built the generator twice in the projected workspace and once in the full
workspace. The two projected binaries matched. The full workspace produced
different executable bytes. The generated client, inventory and rejection
of a stale client agreed. This supports the tested output comparison.
Keep the two build contexts distinct for executable reuse.

The [consumer](../apps/cli-universe/src/IsomerGenerator.integration.ts)
uses two materializations, one per generated file. A title edit reused both.
Changing the response status changed only the client. Changing the case
of an operation ID changed only the inventory. Reverting restored the
original identities. The host still ran the generator for each edit.

### Antfly SDK installation

The [SDK fixture](../apps/cli-universe/src/IsomerAntfly.integration.ts)
checks the [pinned contract](../packages/antfly/README.md#test-the-generated-client)
before building. The owner generates the 372-operation SDK and resolves
its dependencies. Isomer delivers the files in 15 separate requests,
one per top-level product, package metadata file or locked dependency.
This keeps each package below the [plan limit](../packages/isomer/src/snapshot.blood).

We appended a newline to one published file at a time, covering provenance,
the package lock, the HTTP runtime and a validator. Each edit reused 14
requests and changed one artifact. We checked each returned tree on the
first response and on replay, checked the original destinations again,
then reverted and verified the original identities. After the reverts,
all 401 entries matched the owner's inventory, including modes restored
by the host. The [downstream package](../packages/antfly/src/SdkVerify.ts)
compiled and decoded one local response without changing the lock.

These edits measure file delivery. Seven [owner controls](../packages/antfly/src/SdkMutations.ts)
compare fresh assemblies across contract, validator and runtime changes.
The independent command modes use the same generator. No live server
or external account is involved.

### Planning checkpoint

The [project-owned declaration](../packages/meerkat/Isomer.ts) now uses
[generated Swift handles](../packages/meerkat/src/SwiftExecutables.ts).
The [project test](../packages/meerkat/src/Isomer.integration.ts) checks
the live executable inventory before comparing product and target plans.
It delivers the license from the manifest directory, even when launched
from an unrelated working directory. The [discovery tests](../packages/isomer/src/SwiftDiscovery.integration.ts)
exercise a target rename with a stable product name, a missing root
manifest, handwritten output and linked paths. Neither an executable
plan nor a successful inventory check authorizes native execution.

The [adapter tests](../packages/isomer/src/Adapter.integration.ts) now inspect
the bundler, tool and workspace requirements. The [field survey](../packages/isomer/src/Domain.integration.ts)
uses the same restricted language for a catalog and an unmet reporting
requirement. The [layer checks](../packages/isomer/src/Boundary.test.ts)
guard the permitted imports, constructors and instruction names.

In the survey, a comment in a helper changed the declaration revision
while preserving the catalog and its reuse. No data input consumed the
helper's bytes. Editing the station value or the notes changed the
catalog and agreed with a separate empty store. The reporting tool
remained unavailable. The [standalone test](../packages/isomer/src/Standalone.integration.ts)
also challenged each new instruction separately. Refusal left the queue
empty and did not stage the source.

Earlier [generator tests](../packages/isomer/src/Goals.integration.ts)
exercised the platform matrix.
On each ARM64 Mac the platform matrix admitted nine generator plans and
rejected eighteen whose tool family differed from the worker. None ran
the generator. A forty-level shared binary tree failed admission before
expansion. Both machines regenerated both modules from an empty seed and
matched all seven products against independent clean builds and each other.

The [model](../packages/isomer/src/evaluation.qnt) compares 1,215 combinations
of prior and current platforms and probe results. Native execution on Linux,
OS isolation, durable trees and distributed publication remain open.
Apply the [qualification gates](isomer-design.md#qualification-before-accepting-a-worker)
before sharing results. The preceding timings describe the earlier
self-build, with no performance claim for planning.

The [sandbox draft](isomer-design.md#replacing-a-sandbox-backend) now has
two interchangeable [test layers](../packages/isomer/src/sandbox_tests.blood).
Both ARM64 Macs passed 28 Isomer tests, including four contract tests,
and three [Blood Effect](../packages/blood-effect) tests. The fixtures
cover discovery and execution across all nine platform pairs. They reject
missing controls and mismatched replies.

### Sharing a transform within an attempt

A [tree](../packages/isomer/src/tree.blood) may need the same closed
transform in more than one directory. A [native test](../packages/isomer/src/artifact_tests.blood)
counted three dispatches for four demands with three distinct program and
input pairs. Retrying a failed attempt repeated its successful prefix.
The [standalone test](../packages/isomer/src/Standalone.integration.ts)
also checked distinct output names and whole-job replay with a real worker.

We compared the preceding and revised engines with eight children, separate
source names and a new state directory for every request. Each comparison
checked all materialized files and the canonical artifact digest. The
measurements include admission, sandbox execution, publication and
materialization. Each row reports median seconds and the upper bound
from 15 alternating pairs for one count of distinct transforms.

| Host      | Distinct | Previous / revised wall | Upper wall ratio | Previous / revised CPU | Upper CPU ratio |
| --------- | -------: | ----------------------- | ---------------: | ---------------------- | --------------: |
| Argus     |        1 | 0.79 / 0.37             |            0.507 | 0.34 / 0.11            |           0.353 |
| Argus     |        4 | 0.92 / 0.67             |            0.737 | 0.39 / 0.25            |           0.667 |
| Argus     |        8 | 1.07 / 1.05             |            1.019 | 0.43 / 0.42            |           1.047 |
| Rocinante |        1 | 0.67 / 0.35             |            0.545 | 0.42 / 0.11            |           0.286 |
| Rocinante |        4 | 0.76 / 0.57             |            0.760 | 0.42 / 0.25            |           0.596 |
| Rocinante |        8 | 0.89 / 0.89             |            1.012 | 0.44 / 0.44            |           1.000 |

Repeated work improved on both metrics. The all-distinct control stayed
within 1.10× of the original. The only sharing key in this scope is the
pair of verified program and input objects. The worker cannot observe
their filenames. A different attempt, policy or platform starts over.

### Storage and worker experiments

**Checkpoint recovery blocks rollout, 2026-12-29.** On two ARM64 Macs,
the [controller](../packages/isomer/tests/store_owner.rs) let each writer
win in turn. Both clients observed the outcome. During an explicit
checkpoint the controller sent `SIGKILL` after the real logical log
truncation and before its sync. No I/O error was injected. Each of the
four original roots had an empty log and a 32,992-byte write-ahead log
(WAL). A fresh process using default storage refused all four with
`WAL has committed frames but logical log header is missing`. This
demonstrates a failure to reopen after process death. It does not
establish physical data loss or test power failure.

In [Turso's checkpoint sequence](https://docs.rs/crate/turso_core/0.8.4/source/mvcc/database/checkpoint_state_machine.rs#2913)
the logical log shrinks before the WAL. [Recovery](https://docs.rs/crate/turso_core/0.8.4/source/mvcc/database/mod.rs#8861)
rejects committed WAL frames without a logical log header. In a separate
automatic checkpoint experiment on both hosts, an injected log sync
failure left the same file lengths. Commit returned success and reopen
failed. Checking only the return value of commit cannot close this gap.

On `turso_core` 0.9.0-pre.10 the `TRUNCATING` checkpoint barrier is part
of `store_owner`'s un-ignored `BARRIERS` matrix, so the regular suite
covers checkpoint recovery. Run the controller from the repository root:

```sh
cargo test --locked -p isomer-turso --test store_owner
```

**Source-backed recovery, 2026-12-29.** On both ARM64 Macs the
[controller](../packages/isomer/tests/store_owner.rs) exercised an
earlier disposable MVCC owner (now retired and consolidated into
[owner.blood](../packages/isomer/src/owner.blood)) with a real source
file, a literal, a directory and a materialization. A separate client
recaptured the proposal after restart and renewed its ticket only for
the pinned snapshot. An edited source prevented cancellation. An unused
ticket from before restart could neither cancel nor complete the job.
Finishing committed the value without creating a destination.

Resume detected a damaged object, left a deleted result absent and refused
to confirm a changed destination. Explicit delivery recreated a missing
tree. A second store built the same snapshot and matched the expected
file contents. Restoring its log to the exact pre-delivery state left the
correct files in place. Without a receipt both resume and a fresh delivery
request returned `indeterminate`. In the initial experiment a write
conflict on the receipt after materialization produced the same outcome.
The [revised claim](isomer-store.md) moves the competing write ahead of
staging. The controller checks that the losing client sees `conflict`,
both paths stay absent and a fresh request can deliver after restart.

With a reader pinning the log, the controller crossed the checkpoint
threshold. After the reader released its snapshot, the next inspection
drained the log to zero and the destination verified after restart.
The original two-client fixture sometimes stalled after accepting a peer.
The coordinator transport now
uses a nonblocking read with a five-second deadline.
Three consecutive controller runs passed on each Mac. The original
cause remains unconfirmed. The source-backed owner still serializes jobs.
The [rollout gates](isomer-store.md) still apply.

**Renewal outcomes.** A damaged snapshot and a cancelled job each made
the original reconnecting client exit without reporting the owner's
answer. The revised client
returns the refusal before parsing a ticket. The controller also replaces
the logical log with its exact contents before submission. Recapturing
identical inputs returns `indeterminate` while the job is missing. Only
a new submission can create a job.

The controller alone includes the disposable protocol in its executable.
Editing that test module caused zero Blood builds and no activation on
either Mac. With the file removed entirely, cold Blood builds matched
the engine, library and header byte for byte on each host.

**Lost replies.** The [controller](../packages/isomer/tests/store_owner.rs)
killed the source-backed owner after commit and before its reply to
`Finish`, `Cancel` and `Deliver`. The interrupted client reported
`indeterminate`. On both Macs the old owner rejected a fresh retry of
`Finish` as `invalid`. The revised owner
verified the stored trace and tree and returned `committed` without
changing the journal bytes or creating a destination. Retrying cancellation
confirmed it. Retrying delivery preserved the output's modification time.
All three runs per host passed. On the same sources, warm builds matched
independent rebuilds and all 16 standalone tests passed on each Mac.

**Interrupted redelivery.** An earlier crash probe (now ported as real
`SIGKILL` crash barriers through [owner.blood](../packages/isomer/src/owner.blood)
and [tree.blood](../packages/isomer/src/tree.blood) via the test-only
[crash entry](../packages/isomer/tests/owner_crash_entry.blood) in
[store_owner.rs](../packages/isomer/tests/store_owner.rs))
stopped a real writer after clearing the old receipt, after the first
durable file, after comparing the complete staged tree and immediately
after rename. The controller killed the writer at each stop. On both
Macs, inspection left partial and complete staging private. Only a fresh
delivery request published a missing tree. After rename, a matching
tree without a receipt stayed indeterminate even on an explicit retry.
As a control we moved the first stop before receipt invalidation and
restored the old directory. Both runs caught a false `delivered` reply.
The controller also opened a copy of the stopped store before recovery
and checked the original product, trace and cleared receipt. Deleting
the job from that copy failed the check on both hosts.
These process kills leave power loss and interrupted system calls open.

**Delivery failures.** The [production owner](../packages/isomer/src/owner.blood)
checks the wrapper object separately from the committed product. A broken
wrapper failed with `storage` both with and without a destination. A file
obstructing the staging directory also failed before rename and remained
intact. Failures confirming a completed rename remain indeterminate.
These checks assume exclusive access to a private root. The final absence
check and rename are separate system calls.

**Concurrent clients.** Two starters competed for a private root. While
one peer withheld half a frame, two complete, byte-identical submissions
received distinct tickets. Completing the withheld frame issued another
ticket. Only one of cancellation and completion consumed it. Reopening
preserved the winning outcome. Both hosts rejected a version that shared
the ticket between clients. This exercises the [coordinator's socket loop](../packages/isomer/src/coordinator.blood).
The test starts the owner explicitly and still serializes build handlers.

**Rollout held after a partial restore, 2026-12-29.** On each ARM64 Mac
we saved the logical log after schema initialization, let each writer
win in turn and killed the owner after acknowledgment. All four untouched
stores recovered the winning request. We copied each published directory,
verified the copy and replaced only its log with the earlier bytes. All
four copies announced readiness and returned `missing` for that request.
The database, log and WAL together matched the valid pre-commit directory
byte for byte. Reading those files alone cannot distinguish the two histories.
This result concerns a deliberately restored log. The controls in this
experiment killed the process before checkpoint truncation.

The [store plan](isomer-store.md) requires correct answers even when
rollback goes undetected. Recompute lost work and reconcile visible
effects before retrying. The restore trials establish the detection
limit. The source-backed comparison above covers one kind of job.
Repeat it for each additional operation before enabling recovery.

**Checkpoint pressure, 2026-12-29.** In a disposable diagnostic on both
ARM64 Macs, two writers alternated 32 KiB inserts on distinct rows. Each
commit overlapped another writer. The default threshold was 4,120,000
bytes. After 2,016 commits the logical log reached 66,189,889 bytes.
Pausing admissions at the threshold let the outstanding writer commit
alone. Across 15 pauses the largest offset observed after an overlapping
commit was 4,137,413 bytes. This sample excludes transient growth during
the final commit of each pause.

Both schedules recovered the committed rows after a process kill. In one
run per host at that size, opening through the first query took 109 and
143 ms with continuous overlap and 25 and 30 ms with pauses. Including
the full payload scan took 131 and 176 ms with overlap and 324 and 443 ms
with pauses. These single samples include filesystem cache effects.
The [regression test](../packages/isomer/tests/store_owner.rs) checks
reclamation and every payload after reopening a smaller workload. It
aborts the last writer at the first pause, checks the log is still above
the threshold and requires an explicit checkpoint to reclaim space.
Continuous overlap
fails the [rollout criterion](isomer-store.md). Production admission
control, larger transactions and restart latency budgets remain open.

**Bounded overlap.** In the [two-writer test](../packages/isomer/tests/store_owner.rs)
each writer adds one 32 KiB value and an index entry. The test reserves
1 KiB above the payload per writer for framing and metadata, and checks
the growth between visible offsets. It stops admissions at 4,120,000
bytes, aborts the last writer on the first drain and commits it on the
second. Both Macs sampled a maximum offset of 4,137,413 bytes. Each
drain left an empty logical log before the next admission. Reopening
verified every committed payload and the absence of the aborted row.
Automatic checkpoints can hide the last append from sampling. This
workload cannot establish a general encoding bound or peak disk usage.

The [Blood checkpoint policy](../packages/isomer/src/checkpoint.blood)
reads the threshold and logical offset through the generated service.
In three recovery schedules per host, a reader kept the log above threshold
across short writes. A checkpoint returned busy. Ending the reader left the
log above threshold. An explicit checkpoint reclaimed it. The controller
checked both locks, an empty log and a present WAL, killed the owner, then
replayed both requests through the same service on a fresh open. This
tests a drain, without establishing a production bound.

**Recovery through Blood.** After `mise run isomer:build`, run
the [production owner `SIGKILL` tests](../packages/isomer/tests/store_owner.rs)
(`production_owner_survives_owner_loss`,
`production_owner_recovers_build_lifecycle_across_sigkill`,
`production_owner_rejects_future_format_and_backup_restore`, and
`production_owner_real_sigkill_crash_barriers`, all wired into
`mise run isomer:integration`). Creation barriers (`SeedPreCommit`,
`SeedSynced`, `Published`, `RootSynced`) and interrupted redelivery
barriers (`Invalidate`, `FileWritten`, `Staged`, `Rename`, `Complete`)
deliver real `SIGKILL` inside production
[owner.blood](../packages/isomer/src/owner.blood) and
[tree.blood](../packages/isomer/src/tree.blood) (`publish_tree`) via the
test-only [crash entry](../packages/isomer/tests/owner_crash_entry.blood)
(never compiled into the production engine), then recover with the real
production binary.

Two starters elected one owner. Two clients either competed for one
destination or raced cancellation against completion using the
[same job transition](../packages/isomer/src/mvcc_job_tests.blood)
as the single-process race. Each client won in turn. The controller
killed the owner before commit, between commit and delivery, before reply
and after acknowledgment. It also tested normal exit and rollback.
All 24 schedules passed on each ARM64 Mac.
Both requests arrived before the winning transaction recorded their
IDs, payload digests and opposite outcomes together. Digests cover the
operation, snapshot, destination and any proposed bytes. Completion by
client two records attempt one when racing cancellation of that attempt.
Winning cancellation left no claim, product or observation.
Completion committed all three.
On an intact store the replacement recovered both replies after delivery
and rejected a changed payload under either committed ID. A committed
publication without delivery returned `indeterminate`. The probe refused
a corrupted object and a missing trace. When the destination disappeared
it returned `indeterminate` and left it absent. Restoring each file
restored the successful reply. An unexpected sibling in the delivery
directory prevented confirmation and remained untouched.

In four schedules per host, after checking both replies, the controller
replaced only the log with an earlier prefix. It checked byte equality
with the complete pre-commit store. Neither client could recover a
definite outcome. Existing destinations retained their bytes and
modification times. The probe also reports `indeterminate` on absence
after a pre-commit crash. It cannot distinguish these histories. The
fixture assumes a fixed pair of requests and a single closed file.

Each elected test owner drew a fresh epoch from the OS. On restart the
controller presented the original epoch with delayed cancellation and
completion against the fixed revision and nonce. Both operations were
refused, even when rollback restored the matching live row. This test
does not issue replacement tickets to clients.

The replacement then committed another value. The controller killed it,
replayed both requests through Blood again and checked the complete
relations with an independent connection. An unrelated result did not
invalidate an earlier cancellation.
Removing one read, zeroing the digest or sending a premature success
reply failed the checks. One run on Rocinante timed out before the first
commit barrier. The first diagnostic build reset the timeout at each
progress marker. With one 15-second deadline from the second client
through both staged writes, five repetitions of all eight schedules
passed on each host. The cause of the original timeout remains open.
The probe calls the [file and tree helpers](../packages/isomer/src/tree.blood)
directly. The production request path still needs qualification.

A [separate delivery test](../packages/isomer/src/artifact_tests.blood)
rejected an existing tree when the parent directory could not sync.
Restoring the old reconciliation code made that regression test fail.

**Generated MVCC service, 2026-12-29.** After `mise run isomer:build`,
run the [isolated Blood checks](../packages/isomer/internals.md#model-and-worker-experiments)
and `cargo test --locked -p blood-effect -p isomer-turso`.
Both ARM64 Macs generated identical [service declarations and status constants](../packages/isomer/src/mvcc.blood)
from the [core bridge](../packages/isomer/src/mvcc.rs). Its preflight
uses Turso's header layout before a writable open. The tests verified
byte-for-byte preservation of refused legacy and WAL databases.
The service rejects a second open before reading the header. A second
descriptor for the database could release the process's lock on close.
The process test tried a duplicate open and checked the core lock from
another process before and after recovery.

The [Blood tests](../packages/isomer/src/mvcc_tests.blood) opened independent
connections to a temporary database. A competing update failed immediately.
After the first writer rolled back, the second retried and committed.
Reopening recovered its claim. Two first inserts into the same destination
both succeeded before one failed at commit. Disjoint inserts both committed.
Invalid SQL left its transaction open for explicit rollback. Substituting
the busy-snapshot status for the expected write conflict broke exactly
the two conflict tests on each host.
In a separate race both connections read the same job revision and
ticket before either wrote. Completion staged its product before
contending with cancellation for the job row. Each writer won with
the losing write on either side of commit. The older snapshot still
read a live job after commit, but its write conflicted. After reopening,
the product existed only when completion won. The conditional update
requires a live job, matching revision and matching nonce. Even a
current ticket cannot change a terminal job. The service tests
exercise one process. The [coordinator](../packages/isomer/src/coordinator.blood)
still needs to hold the database for clients under its lifetime lock.

**Concurrent publication, 2026-12-29.** Run
`cargo test --locked -p isomer-turso --test store_owner` on a prepared
checkout. The [disposable owner](../packages/isomer/tests/store_owner.rs)
uses the pinned Turso core. Two processes compete to start the owner.
One exits on lock contention. Two clients reach the surviving process.
The fixture's socket helper accepts a missing or stale socket and preserves
unrelated files and symbolic links. A separate process also tried to open
the database directly while the owner held it. The core refused that open.
The [coordinator tests](../packages/isomer/src/coordinator_tests.blood)
separately check that Blood accepts a stale socket and rejects links to
it at the socket and lock paths.
The owner interleaves independent transactions deterministically. Both
stage a value and two ordered reads. Both try to claim the same destination.
The loser observes a typed conflict and checks the winning rows from a
fresh snapshot. Two independent destinations can both commit.
In another schedule, the second writer conflicts twice before the first
rolls back. It then succeeds with a fresh transaction. The test rejects
null guard keys and rolls back a transaction left active by invalid SQL.

On each Mac, killing the owner before commit left neither candidate.
Killing it after commit, before or after the reply, recovered exactly
the winning claim, value and ordered reads. The test checks that the
logical log advances at commit. It also kills the owner at two checkpoint
boundaries. One test pauses inside the real checkpoint just before the
logical log file is truncated. A test file wrapper signals this point
only after acknowledgment, while the file is still nonempty. The other
uses the default storage and waits for the checkpoint to finish and
the log to shrink. Both recover the same rows with a new process using
default storage. Each writer won once at each of the five crash points.
The fixture requests full synchronization on every connection and reads
back the settings. Killing a process does not simulate a power failure.
The [model](../packages/isomer/src/evaluation.qnt)
checks both winner orders and exposes write skew if the physical guards
differ for the same logical destination.

These five stops passed. The additional stop between truncation and sync
blocks the [owner plan](isomer-store.md) on this pin.
The historical per-call SDK adapter was later retired in favor of the
persistent [owner](../packages/isomer/src/owner.blood). The experiment
uses fixture values and a test socket. It does not
qualify production routing, object verification, other checkpoint phases,
power loss or replay of a request with an uncertain outcome.

Both ARM64 Macs running macOS 27.2.1 passed the workspace check, frozen
package check, scoped lint, 31 Isomer tests, three [Blood Effect](../packages/blood-effect)
tests and seven [Quint](https://quint-lang.org) checks including 2,000
simulation samples. The [recovery model](../packages/isomer/src/evaluation.qnt)
checks all 16 subsets of two output and two trace objects.

**Publication contract.** A follow-up run on both Macs passed eight
checks including 2,000 simulation samples per host. The model rejects
replies from an earlier owner generation after restoring an attempt
number. It checks all 16 placements of one file and trace across two
stores. Only verified copies count for reads. The local owner requires
both objects pinned locally to publish. The model assumes honest evidence
and atomic transactions.

**Embedded declarations.** A disposable [Rust](https://www.rust-lang.org/)
executable on each Mac embedded [rquickjs](https://docs.rs/rquickjs/) 0.15.0
and a Bun 1.5.0 bundle of Effect 4.2.1, the [goals](../packages/isomer/src/Goals.ts),
[declarations](../packages/isomer/src/Declaration.ts) and
[schema](../packages/isomer/src/Schema.ts). A synchronous `Files.text`
goal containing Unicode produced the same encoded proposal as Bun in an
otherwise empty directory with an empty `PATH`. The bare engine lacked
`TextEncoder`. The passing probe supplied UTF-8 conversion and
`structuredClone` and made calls to `Date.now()`, `new Date()`,
`performance.now()` and `Math.random()` throw. This checks one declaration
path. It leaves [end-to-end qualification](isomer-design.md#one-executable-per-host),
including Blood, Turso, asynchronous execution and Linux, open. The
throwing functions were test instrumentation, never a security boundary.

**Standalone text goal.** The [Blood executable](../packages/isomer/src/main.blood)
now runs an [asynchronous declaration](../packages/isomer/src/Declare.ts)
in a fresh [QuickJS context](../packages/isomer/src/host.rs). The
[integration test](../packages/isomer/src/Standalone.integration.ts) copies
only that executable, clears the search path, compares the plan with the
development client, and reopens the file and trace on a second invocation.
It checks empty input, Unicode, embedded zero bytes, corruption, invalid
UTF-8, the frame limit and cancellation before admission. This covers a
trusted literal on ARM64 macOS.

**Journal and transforms.** The same test now submits a directory,
removes the source and resumes from the [snapshot](../packages/isomer/src/snapshot.blood).
It checks a cancelled ticket against a later admission, verifies each leaf
on reuse and preserves a conflicting destination for reconciliation. The
[restricted worker](../packages/isomer/src/transform.blood) changes
`hello` to `Aello`. The public goal reuses the result. A module with an
import, a looping module, invalid bytes and oversized input all fail.
This covers caller-driven recovery on two ARM64 Macs. Automatic scheduling,
power loss and Linux enforcement remain open.

**Storage.** The [single-owner experiment](../packages/isomer/src/artifact_tests.blood)
rejected missing, corrupt and symlinked objects, cancelled attempts,
duplicate completion and stale writers. A disposable driver used the
same helpers with each host's local archive (58,457,960 and 57,663,688
bytes). It committed a small result, claimed attempt two, staged the
archive and stopped itself with `SIGKILL` before publication. A new process
read the previous result and saw attempt two still running. Attempt three
reused the staged bytes and stopped immediately after publication. Another
process verified the new archive and trace and saw a complete attempt.
This checked the [commit boundary](isomer-design.md#publishing-and-restoring-objects)
on each host. It did not test power loss, concurrent writers or automatic
rescheduling. The two archives were independent fixtures built with
different toolchains, outside the reproducibility comparison.

**Native isolation.** The [Seatbelt probe](../packages/isomer/src/seatbelt_tests.blood)
uses [sandbox-exec](https://developer.apple.com/forums/thread/661939)
with a default-deny policy, the system loader profile and an empty
environment. The declared copy worked. Undeclared reads, including through
a symlink and a second executable, input replacement, an outside write
and a loopback connection returned permission errors. Wall time remained
readable and two UUIDs differed. The layer refuses execution. It has no
proof of complete dependency discovery or descendant cleanup.

**Compiler probe.** On both Macs, [Clang](https://clang.llvm.org/) 21.0.0
compiled a freestanding increment function with an empty environment.
We invoked the front end directly for ARM64 macOS. The default-deny policy
allowed the compiler, toolchain libraries, one source, parent metadata
and a private output directory. Each 376-byte object matched an unrestricted
control and its counterpart on the other Mac. Forcing inclusion of a
sibling header and writing outside the output directory both failed with
permission errors. This probe covers one compiler invocation. It does
not qualify a driver, linker or compiler subprocess tree.

**Linux isolation probes.** On Argus, [Apple Container](https://github.com/apple/container)
1.7.1 ran [Alpine Linux](https://alpinelinux.org/) 3.23.2 on ARM64 and
translated x86-64. The non-root runs had zero effective capabilities,
a read-only root, no checkout mount and only loopback. Both sorted a
two-line input to the same digest as an independent local reference.
Both could still read wall time and random bytes. These were disposable
container probes. Neither qualifies a native worker. A native x86-64
host and the Linux engine remain untested.

**Portable computation.** In a disposable [Wasmi](https://github.com/wasmi-labs/wasmi)
1.1.0 experiment each Mac evaluated integer multiplication in 256 fresh
stores. The harness refused eight modules with imports before instantiation,
disabled floating point, allowed no memories or tables and trapped an
infinite loop at a fuel budget of 10,000. These checks cover a candidate
for closed computations only. The later [worker](../packages/isomer/src/worker.rs)
adds one bounded memory for byte transfers. Publication remains with Blood.

## 2026-12-30 qualification update

Milestones 1–5 are recorded in the local evidence archive at
`packages/isomer/.build/isomer-m2-m3/RESULTS.md` (gitignored, not a
repository link) and the [store plan](isomer-store.md). Argus and
Rocinante ran `rustc 1.100.1`, Blood 0.0.20 and Quint 0.35.0; the Linux
containers ran `rustc 1.101.0`.

- **Milestone 1 · Storage recovery.** All 8 `turso_*` crates are pinned
  at exact `0.9.0-pre.10` in [Cargo.lock](../Cargo.lock) with no
  collateral `js-sys` or `wasm-bindgen` downgrade. The
  [bridge](../packages/isomer/src/mvcc.rs) rejects `PRAGMA`, `ATTACH`,
  `DETACH` and `VACUUM` at parse time, latches poisoned handles on
  fatal errors, wraps Apple `FullFsyncIO` open-time recovery and owns
  `OWNER_CHECKPOINT_LIMIT = 4,120,000`. Both ARM64 Macs passed 24/24
  [Quint](https://quint-lang.org) checks, clippy with `-D warnings`
  clean, 24/24 Rust library tests and 8/8 runnable
  [store owner tests](../packages/isomer/tests/store_owner.rs). The
  suite covers 8 crash points and 4 injected I/O errors for both
  winners, 16 interrupted open-time reopens from T and W, and an
  overlap drain with automatic checkpoints disabled that peaked at
  4,169,720 bytes against the 4,187,584-byte cap. All 4 saved 0.8.4
  crash roots reopened through both `mvcc::open` and `store_owner`.
  Projection state lives under `.build/projections`; `isomer.db` and
  `store/owner.db` use fresh LML3 v3 roots with no `-v2` suffix.
- **Milestone 2 · Durable owner.** The production owner in
  [owner.blood](../packages/isomer/src/owner.blood) plus
  [coordinator.blood](../packages/isomer/src/coordinator.blood) and
  [main.blood](../packages/isomer/src/main.blood) runs one long-lived MVCC
  owner over `store/owner.db` with a persistent `CheckpointGate` that
  reserves before `BEGIN` and releases after `COMMIT` or `ROLLBACK` with
  log-delta enforcement aligned with
  [evaluation.qnt](../packages/isomer/src/evaluation.qnt). It also persists
  the canonical `SharedCache` (`evaluation`, `evaluation_manifest_entry`,
  `evaluation_trace` — used by [sealed.blood](../packages/isomer/src/sealed.blood)
  and verified across restart in [owner_tests.blood](../packages/isomer/src/owner_tests.blood))
  and rule snapshots (`rule_snapshot`, `rule_definition`, `rule_record` —
  used by `owner_evaluate_rules`) in normalized BCNF tables
  (`OWNER_FORMAT = 1`, alongside `request`).
  Immutable rule requests coalesce as `.Identical`; owner
  mutations always use `.Individual`. The request table binds request IDs
  to payload digests, fences destination claims and cancellation against
  completion, and starts automatically via `serve-idle`.
  - **Production owner**
    ([owner.blood](../packages/isomer/src/owner.blood) +
    [coordinator.blood](../packages/isomer/src/coordinator.blood)):
    [Owner.integration.ts](../packages/isomer/src/Owner.integration.ts)
    covers automatic startup, racing starters, destination
    conflict/release, cancellation/completion fencing, replay/mismatch,
    idle `SIGKILL` restart with a stale ticket and `Resume`, and legacy
    `isomer.db` refusal;
    [owner_tests.blood](../packages/isomer/src/owner_tests.blood) covers
    busy-drain gate latching, destination claim conflict/release,
    persistent `SharedCache` restart reuse with early cutoff, idempotent
    invalid transitions, future-format refusal, and relational
    rule-snapshot persistence; and
    [store_owner.rs](../packages/isomer/tests/store_owner.rs) drives
    `production_owner_survives_owner_loss`,
    `production_owner_recovers_build_lifecycle_across_sigkill`,
    `production_owner_rejects_future_format_and_backup_restore`, and
    `production_owner_real_sigkill_crash_barriers` (real `SIGKILL`
    through production `owner.blood` and `publish_tree`). The
    earlier disposable probe (`mvcc_build_tests.blood` /
    `owner_probe.blood`) is retired; live I/O-failure injection through
    `@owner` frames remains open (see [isomer-store.md](isomer-store.md)).
- **Milestone 3 · General reuse.** [value.blood](../packages/isomer/src/value.blood)
  defines the canonical `NodeKey` / `Value` / `Trace` / `SharedCache`
  boundary, exercised by [value_tests.blood](../packages/isomer/src/value_tests.blood)
  and persisted in `store/owner.db`'s normalized `evaluation`,
  `evaluation_manifest_entry` and `evaluation_trace` tables
  ([owner_tests.blood](../packages/isomer/src/owner_tests.blood)); wiring
  it into the live [evaluate.blood](../packages/isomer/src/evaluate.blood)
  / [tree.blood](../packages/isomer/src/tree.blood) paths remains open.
  [Reuse.lean](../packages/isomer/src/Reuse.lean) proves
  5 theorems with 0 `sorry` and 0 custom axioms:
  `sharedSoundnessRule`, `sharedSoundnessTransform`,
  `crossEvaluatorReuse`, `equalOutputEarlyCutoff` and
  `policyMismatchRefusesReuse`.
- **Milestone 4 · Scorecard tooling and incrementality.** The milestone
  added [Scorecard.ts](../packages/isomer/src/Scorecard.ts) (12 tests),
  [IsomerTiming.ts](../apps/cli-universe/src/IsomerTiming.ts) wired to
  Scorecard and Platform, and the
  [Warm.integration.ts](../packages/isomer/src/Warm.integration.ts)
  unification, then reconfirmed the warm self-build on Zeus with 15
  pairs and `target=build`: wall 0.707× [0.687, 0.732] and CPU 0.759×
  [0.753, 0.759], within the 0.80× budget. It fully reused all 4
  imports, the library, the engine and both projections.
  [Build.integration.ts](../packages/isomer/src/Build.integration.ts),
  [Cargo.integration.ts](../packages/isomer/src/Cargo.integration.ts)
  and [Swift.integration.ts](../packages/isomer/src/Swift.integration.ts)
  all passed (5/5). Two criteria remain open plan deviations requiring
  user awareness: (a) Cargo shadow prediction is retired with Cargo
  staying authoritative
  ([decision](decisions.md#cargo-decides-native-package-freshness-2026-12-29)),
  and (b) the standalone binding-only 0.80× warm target remains open.
- **Platform qualification.** [Platform.ts](../packages/isomer/src/Platform.ts)
  is wired into
  [Generation.ts](../packages/isomer/src/Generation.ts),
  [Bindings.ts](../packages/isomer/src/Bindings.ts) and
  [Build.ts](../packages/isomer/src/Build.ts). [FileLock.ts](../packages/isomer/src/FileLock.ts)
  implements Darwin `O_SHLOCK`/`O_EXLOCK` and Linux libc `flock(2)` for
  pre-bootstrap build ownership; the
  Linux path fails closed when `flock(2)` is unavailable, is statically
  checked, and is not yet executed on native Linux (M5a parallel track).
  Verification covers
  3-target `cargo-deny`, Rust library and `store_owner` suites, Blood
  lint and native test suites (including `owner_tests.blood`,
  `sealed_tests.blood`, and `verify_tests.blood`), Quint, Lean
  (`Reuse.lean`, proving the finite tree fragment and `SharedReuse`
  core), and the Bun/Effect integration suites (`isomer:integration`).
- **Target Ladder Steps 2–13.** Step 2
  persists `SharedCache` in `store/owner.db`'s normalized BCNF tables
  (`OWNER_FORMAT = 1`) with a persistent `CheckpointGate`.
  Steps 3–9 add or expand the repository
  [Isomer.ts](../packages/isomer/Isomer.ts) manifests for
  [oxlint-effect](../packages/oxlint-effect/Isomer.ts),
  [meerkat](../packages/meerkat/Isomer.ts),
  [macos-tcc](../packages/macos-tcc/Isomer.ts),
  [openapi-blood](../packages/openapi-blood/Isomer.ts) and
  [antfly](../packages/antfly/Isomer.ts) alongside the
  [self-build](../packages/isomer/Isomer.ts); all six are verified
  deterministically by
  [UniverseManifests.integration.ts](../packages/isomer/src/UniverseManifests.integration.ts)
  and [meerkat/Isomer.integration.ts](../packages/meerkat/src/Isomer.integration.ts);
  native toolchains remain authoritative for compilation. Step 10 adds
  [Checks.ts](../packages/isomer/src/Checks.ts): `selectChecks` verifies
  content, tool and configuration digests plus passing evidence (never
  path-only hashes), and the catalog is conformance-checked against
  [`.config/hk.pkl`](../.config/hk.pkl) step names;
  [Checks.test.ts](../packages/isomer/src/Checks.test.ts) covers declarative
  check selection, full-gate reconciliation and missing-evidence forced-run
  behavior. Live `hk` replacement is held for approval. Step 11 adds
  [Remote.ts](../packages/isomer/src/Remote.ts) worker compatibility, epoch
  fencing, SHA-256 transfer verification, cohort deduplication and
  transport-inclusive scorecards tested in
  [Remote.test.ts](../packages/isomer/src/Remote.test.ts); live cross-host
  daemon scheduling remains open. Step 12 adds
  [Activation.ts](../packages/isomer/src/Activation.ts) with
  [Activation.integration.ts](../packages/isomer/src/Activation.integration.ts)
  covering transactional install, zero-mutation repeat, upgrade, rollback,
  drift refusal preserving user data, interrupted recovery and GC in
  disposable destinations, refusing `/` and live `$HOME`. Step 13 adds
  [Composition.ts](../packages/isomer/src/Composition.ts) with 5
  person-neutral fixture tests in
  [Composition.integration.ts](../packages/isomer/src/Composition.integration.ts)
  and 3 real-device tests in
  [IsomerComposition.integration.ts](../apps/cli-universe/src/IsomerComposition.integration.ts)
  in `apps/cli-universe` covering deterministic composition, reversed
  discovery order, executable-bit propagation, zero-mutation re-evaluation,
  collision rejection, drift refusal, fail-closed/reported unsupported
  dotfile modes and package-escape refusal in disposable destinations.
  `materializeDevicePlan` propagates executable bits, confines
  package-relative sources, and fails closed by default on unsupported mise
  dotfile modes (external `~/` sources, `mode = "template"`, `merge = true`)
  — or reports them explicitly under `skipUnsupported` — rather than
  fabricating placeholder content; live mise parity for templates and merge,
  and live `$HOME` switchover, remain open.
- **Linux portability.** [`.config/deny.toml`](../.config/deny.toml) targets
  `aarch64-unknown-linux-gnu` and `x86_64-unknown-linux-gnu` in addition
  to `aarch64-apple-darwin`, and
  [bootstrap.blood](../packages/isomer/src/bootstrap.blood) selects
  `isomer.so`, `rustc -vV` and the GNU `stat -c` link/ownership fields on
  non-macOS hosts (unexecuted on Linux). [mise.lock](../mise.lock) pins
  Blood 0.0.30's `linux-x64` and `macos-arm64` release assets (Blood 0.0.30
  also publishes an official `linux-arm64` release asset, removing the earlier
  0.0.20 source-build gap). A Linux Wasm isolation backend remains open.

### Per-host qualification evidence

M5a's native Linux x86-64/ARM64 hardware qualification is a **parallel
track** and does not block macOS milestones. Evidence is recorded per host
and mirrored in [roadmap.md](roadmap.md#in-progress):

| Platform     | M5a qualification scope                                                                                  | Evidence and status                                                                                                                                                                                                                                                                                                                                                                                                                | Track         |
| ------------ | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| ARM64 macOS  | Baseline host: Seatbelt `Sealed`, Bun/Effect E2E, Rust/Blood/Lean/Quint                                  | Rocinante / Argus / Zeus verification (`hk`, `isomer:integration`, Rust, Blood, Lean, Quint); production store cutover (`OWNER_FORMAT = 1`), production `SIGKILL` owner tests, Lean (`Reuse.lean`), Quint and Bun/Effect integration suites                                                                                                                                                                                        | Host baseline |
| ARM64 Linux  | Official Blood 0.0.30 `linux-arm64` binary, Linux `Sealed` bridge, `flock(2)` FFI, native Bun/Effect E2E | Native aarch64 GNU/Linux via [OrbStack](https://orbstack.dev) on Argus (Linux 7.2.12 aarch64): `LinuxNamespaces` qualified for 7 controls (`pivot_root`, recursive `MS_RDONLY` bind mounts, `PR_SET_NO_NEW_PRIVS` + capability drop, `close_range`, `CLONE_NEWPID`, `CLONE_NEWNET`, `CLONE_NEWIPC`); Rust library and `store_owner` suites pass. Blood/Linux `Sealed` execution, Linux Wasm sandbox and Bun/Effect E2E remain open | M5a parallel  |
| x86-64 Linux | Official Blood 0.0.30 `linux-x64` binary, Linux `Sealed` bridge, `flock(2)` FFI, native Bun/Effect E2E   | Rosetta-translated x86_64 GNU/Linux probe via OrbStack Docker on Argus: translated probe only (`libisomer_turso.a` + Rust tests); native hardware qualification remains open                                                                                                                                                                                                                                                       | M5a parallel  |

**M5–M10 ownership and budgets.** Every milestone carries the existing
[comparison targets](#comparison-targets): warm unchanged or unrelated
requests `≤0.80×` direct wall and CPU; required edit or revert `≤1.10×`
direct wall and CPU. Explicit owners for previously unowned prerequisites:
`FRAME_LIMIT` bypass — [protocol.blood](../packages/isomer/src/protocol.blood),
[entry.blood](../packages/isomer/src/entry.blood),
[coordinator.blood](../packages/isomer/src/coordinator.blood),
[projection.blood](../packages/isomer/src/projection.blood) and
[Frame.ts](../packages/isomer/src/Frame.ts) under M6a; GC physical sweep and
eviction policy — [owner.blood](../packages/isomer/src/owner.blood) with
[ActivationStore.ts](../packages/isomer/src/ActivationStore.ts) under
M6a/M5b/M10; `Isomer.lock` editor and `hk` wiring — [Lock.ts](../packages/isomer/src/Lock.ts),
[lock.blood](../packages/isomer/src/lock.blood),
[LockScope.ts](../packages/isomer/src/LockScope.ts) with
[`.config/hk.pkl`](../.config/hk.pkl),
[`.zed/settings.json`](../.zed/settings.json) and [`.nvim.lua`](../.nvim.lua)
under M6b/M8.

Open gaps remain ARM64 Linux Blood qualification (Blood 0.0.30 now publishes
an official `linux-arm64` release asset alongside `linux-x64`),
Linux Landlock and Windows backends, native Linux Bun/Effect end-to-end
tests, native x86-64 Linux hardware qualification (M5a parallel track), the
Linux `flock(2)` FFI path in [FileLock.ts](../packages/isomer/src/FileLock.ts)
statically checked but unexecuted on native Linux, wiring `Goals.invoke`
declarations onto `sealed.blood` (owned by M6c-1 with `bun`), and the
standalone binding-only warm 0.80× target (owned by M5b after its
`Bindings.ts` causal latency breakdown). Cargo
shadow prediction stays retired (an open plan deviation requiring user
awareness), and power-loss durability remains unqualified. Current
M1–M4 implementation status: **M1** production store cutover is active
(`coordinator.blood`, `projection.blood`, `artifact.blood`, and
`work.blood` unified on `owner.blood` / `store/owner.db`,
`OWNER_FORMAT = 1`, with executables, contained symlinks, startup
reconciliation, and `SIGKILL` recovery); **M2** Blood-owned `Sealed`
execution (`sealed.blood`, `isomer sealed-exec`) runs only through macOS
Seatbelt today with hostile isolation and early cut-off
(`Sealed.integration.ts`); **M3** exercises hermetic fixture, Bun-package,
and `mise`-territory config targets under Seatbelt
(`SealedTargets.integration.ts`); and **M4** qualifies the
`LinuxNamespaces` sandbox layer in [sandbox.rs](../packages/isomer/src/sandbox.rs)
on Linux 7.2.12 aarch64 for its 7 enforced controls. The
[M5–M10 local completion plan](decisions.md#close-isomer-m5m10-locally-inside-universe-with-a-mise-provisioning-seam-2026-12-31)
(tracked in [roadmap.md](roadmap.md#in-progress)) carries this forward
through 3-platform parity, split M6c-1/M5b/M6c-2 `Sealed` native drivers,
2-stage self-hosting, `hk` retirement, the `MiseImporter` provisioning seam,
and transactional device convergence; multi-host remote transport is
deferred for a separate design pass. User approval gates that remain held
back are root-helper installation, live `$HOME` switchover and live `hk`
replacement.
