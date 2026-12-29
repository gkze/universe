# Isomer build targets and measurements

**Current step 2 · Self-build.** A [typed build goal](../packages/isomer/src/Client.ts)
requests native products and both generated modules together. The
[local reuse check](#native-reuse) can omit both Blood builds. The
[native input checks](#native-inputs) distinguish the two local Rust crates
and the default Blood test batch. Overlapping builds can share a Cargo
invocation. Standalone builds still run Cargo. Measure the remaining
cost before moving to [oxlint-effect](../packages/oxlint-effect).
The [design checkpoint](isomer-design.md) adds typed plans and a bounded
reuse model for ARM64 macOS, ARM64 Linux and x86-64 Linux. Only macOS
has run the native checks. The [storage and worker experiments](#storage-and-worker-experiments)
cover durable admission, recovery and a restricted transform on ARM64 macOS.
General native tools still need qualification.

Use the [walkthrough](../packages/isomer) to try the current build.
Use the [scorecard](#scorecard-for-every-step) to judge a change and
[current evidence](#current-evidence) to see which tests have run.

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

| Step | Target | What the next comparison must establish | State |
| ---: | --- | --- | --- |
| 0 | [Evaluation model](../packages/isomer/src/evaluation.qnt) and [Blood](https://blood-lang.org) [oracle](../packages/isomer/src/evaluate.blood) | Fresh and reused results, errors and demanded edges agree across edits, cycles, restarts and interruptions in the tested domain. | Bounded checks passed |
| 1 | [Isomer bindings](../packages/isomer/src/Bindings.ts) | Skip unchanged service and schema emissions independently. Restore prior outputs and share one cold execution per projection with a valid seed. | Tested, cost open |
| 2 | [Isomer native build](../packages/isomer/src/bootstrap.blood) and bindings together | One typed goal covers the emitter, store archive, library, header, coordinator and generated modules. Bootstrap with both modules absent. Compare with an independent native build. | Local Blood reuse and overlapping Cargo validation, cost open |
| 3 | [Oxlint](https://oxc.rs/docs/guide/usage/linter) [addon](../packages/oxlint-effect/src/Build.ts) | Separate wrapper edits from native recompilation. Match the clean binary, loader, types and diagnostics in a separately installed consumer. | Planned |
| 4 | [Network filter tests and extension](../packages/meerkat/README.md#check-the-network-filter) | Ask [SwiftPM](https://www.swift.org/documentation/package-manager/) for membership. Distinguish unrelated edits, implementation changes, public changes and reverts across both products. | Planned |
| 5 | [macos-tcc](../packages/macos-tcc/Package.swift) | Resolve an external dependency and share the core library across a CLI and tests. Check fixture behavior without touching live privacy settings. | Planned |
| 6 | [openapi-blood generator](../packages/openapi-blood/src/Verify.ts) | Build a tool as an artifact. Compare its bytes, generated source, inventory and offline behavior with a clean build. | Planned |
| 7 | [Antfly SDK](../packages/antfly/SDK.md) | Track specification, generator, validators, runtime and lock inputs separately. Compile and run an independent offline consumer after mutations. | Planned |
| 8 | [Meerkat runtime and tests](../packages/meerkat/src/Build.ts) | Compose [Effect](https://effect.website) declarations, [Cargo](https://doc.rust-lang.org/cargo/) artifacts and [Swift](https://www.swift.org) targets. Verify cross-language propagation, test identities and diagnostics. | Planned |
| 9 | [Meerkat app and archive](../packages/meerkat/Tools/Bundler/Bundler.swift) | Compare complete unsigned bundles on compatible hosts, including paths, modes, links and resources. Verify the bundled CLI. | Release reproducibility blocked |
| 10 | [Universe CLI](../apps/cli-universe), [repository policy](../packages/repository-policy) and [hooks](../.config/hk.pkl) | Reconcile every decision with the independent full gate. Inject missing evidence and prove the affected checks run. | Planned |
| 11 | Shared builds on two hosts | Deduplicate eligible work across machines. Test incompatible workers, lost owners, corrupt transfers and recovery. Compare against local execution including transport. | Planned |
| 12 | [Tools](../packages/cli-tools), [dotfiles](../packages/xdg) and app activation | In disposable destinations, verify install, upgrade, rollback and recovery. Preserve user data and collect only unreferenced artifacts. | Planned |
| 13 | [Generic device](../apps/device-macos), then [user](../apps/user-gkze) and [device](../apps/device-zeus) composition | Compare a fresh setup and existing machine state against [mise](https://mise.jdx.dev). A second evaluation must make zero unnecessary mutations. | Planned |

Step 2 is the architectural checkpoint. [Effect](https://effect.website)
requests a goal and controls activation. The [Blood bootstrap](../packages/isomer/src/bootstrap.blood)
asks the native toolchains for their products. The [projection cache](../packages/isomer/src/projection.blood)
and [rule evaluator](../packages/isomer/src/reuse.blood) now share
[candidate lookup and publication](../packages/isomer/src/resolve.blood).
They still validate different evidence. The bootstrap must work before
either exists. It can reuse one complete native result under a conservative
[workspace contract](../packages/isomer/internals.md#when-blood-runs).
It has no general native dependency graph yet.

Run cross-host controls as soon as a target permits them. Running tests
on two machines alone gives no evidence of distributed scheduling. At
step 9, keep [compiling icons from source](../packages/meerkat) and
include both `Assets.car` and `AppIcon.icns` in byte comparisons. Keep
the current build and deployment authorities until their replacements
meet the applicable gates. A benchmark never grants permission to deploy.

## Scorecard for every step

**Correctness gates every comparison.** Require zero incorrect omissions,
stale edges, invalid publications, unauthorized effects and mismatches with
the independent reference. Check the actual consumer, including failures,
exit status, diagnostics, test identities and deterministic artifact bytes.
Exercise cancellation, interruption and restart where state is shared.
If evidence is incomplete, widen the work and record why. Keep untested
cases open. Never trade a wrong result for speed.

| Measure | Record on each run | Direction |
| --- | --- | --- |
| Granularity | Smallest changed fact, smallest safe native action, actual units and edges visited at each level | Narrow both levels |
| Precision | Required, selected, missed and excess units, recall, precision and work amplification | Zero misses, minimize excess |
| Propagation | Edges eligible to stop, edges stopped and first downstream leak | Stop at every unchanged consumed result |
| Reuse | Eligible and actual hits, restored prior results, invocations omitted, native cache hits, builds, tests and writes | Maximize safe omissions and restorations |
| Coalescing | Identical demands, distinct keys, executions per key, waits and retries | One successful execution per concurrent cold key without faults |
| Time and CPU | End-to-end wall time, total CPU and time in discovery, execution, verification, storage, collection and tracing | Reduce both against direct execution |
| Scale and storage | Unrelated file counts and bytes, bytes read, written, transferred, retained and reclaimed | Bound growth for an unchanged dependency set |
| Configuration | Inferred facts by source, handwritten rules, repeated claims, maintenance edits and active setup minutes | Minimize manual work and duplication |
| Coverage | Eligible targets, supported targets, explained decisions, conservative fallbacks and unknown cases | Explain every decision and increase verified coverage |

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

| Case | Target |
| --- | --- |
| Complete dependency evidence | 100% recall in every case, precision ≥90% and amplification ≤1.10× per tool at both levels |
| Unrelated edits | Omit ≥80% of independently avoidable invocations per family |
| Warm unchanged or unrelated request | Wall and CPU upper bounds each ≤0.80× direct |
| Required edit or revert | Wall and CPU upper bounds each ≤1.10× direct |
| Unrelated inventory at 1×, 2× and 10× | Discovery plus verification wall and CPU at 10× each ≤2× the original |
| Eligible distributed request | Wall upper bound <0.90× local and total CPU upper bound ≤1.10× local in the same case |
| Independent adoption | At most five handwritten rules and 60 active setup minutes per project. Zero duplicate native relationships or maintenance edits for routine changes. |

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
time bun packages/isomer/src/Bin.ts build --check --fresh --metrics
time bun packages/isomer/src/Bin.ts build --check --metrics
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

### Step 1

On 2026-12-28 the [binding tests](../packages/isomer/src/Bindings.integration.ts)
checked that moving the header preserved both hits, adding an export
invalidated only the service and changing declarations invalidated only
the schema. A revert restored both. Concurrent CLI clients with a valid
seed shared one cold execution per emitter.

The [binding comparison](../packages/isomer/README.md#measure-binding-reuse)
used 15 warm pairs per host. Across 30 incremental commands, both
emitters hit every time and no generated file changed. Each ratio below
is the median of incremental divided by direct within each pair. Brackets
show the 95% interval, using ranks 4 and 12 of 15. Keep each host separate.

| Host | Direct → warm wall (ms) | Paired wall ratio | Paired CPU ratio |
| --- | ---: | --- | --- |
| Argus | 216 → 315 | 1.47× [1.38, 1.50] | 1.69× [1.62, 1.73] |
| Rocinante | 162 → 297 | 1.82× [1.81, 1.85] | 1.91× [1.87, 1.91] |

These results include process startup and exclude native compilation.
They cover the two emitters. Whole-build savings, scale, configuration
burden and the breakdown of overhead remain unmeasured.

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

| Host | Goal | Direct → warm wall (ms) | Paired wall ratio | Paired CPU ratio |
| --- | --- | ---: | --- | --- |
| Argus | Full build | 874 → 933 | 1.07× [1.06, 1.09] | 1.11× [1.11, 1.12] |
| Rocinante | Full build | 948 → 1,019 | 1.08× [1.07, 1.08] | 1.11× [1.10, 1.12] |
| Argus | Bindings only | 220 → 276 | 1.24× [1.22, 1.30] | 1.36× [1.35, 1.38] |
| Rocinante | Bindings only | 171 → 244 | 1.43× [1.42, 1.45] | 1.52× [1.46, 1.57] |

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

| Host | Direct → warm wall (ms) | Paired wall ratio | Direct → warm CPU (ms) | Paired CPU ratio |
| --- | ---: | --- | ---: | --- |
| Argus | 818 → 673 | 0.827× [0.819, 0.836] | 830 → 740 | 0.892× [0.881, 0.892] |
| Rocinante | 889 → 747 | 0.839× [0.831, 0.842] | 950 → 850 | 0.895× [0.885, 0.896] |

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

| Host | Direct → warm wall (ms) | Wall ratio | Direct → warm CPU (ms) | CPU ratio | Cargo | Discovery |
| --- | ---: | --- | ---: | --- | ---: | ---: |
| Argus | 831 → 686 | 0.826× [0.822, 0.835] | 850 → 750 | 0.882× [0.882, 0.893] | 261 | 58 |
| Rocinante | 892 → 743 | 0.836× [0.829, 0.840] | 960 → 850 | 0.885× [0.875, 0.896] | 311 | 74 |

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

| Host | Workload | Pairs | Wall (ms) | Wall ratio | CPU (ms) | CPU ratio |
| --- | --- | ---: | ---: | --- | ---: | --- |
| Argus | Two callers | 15 | 1322 → 1078 | 0.816× [0.801, 0.820] | 1540 → 1310 | 0.850× [0.835, 0.863] |
| Argus | Standalone | 15 | 818 → 685 | 0.835× [0.830, 0.846] | 840 → 750 | 0.882× [0.881, 0.893] |
| Rocinante | Two callers | 31 | 1408 → 1126 | 0.799× [0.798, 0.801] | 1730 → 1460 | 0.839× [0.834, 0.844] |
| Rocinante | Standalone | 15 | 886 → 736 | 0.836× [0.826, 0.841] | 950 → 850 | 0.885× [0.884, 0.895] |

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

| Host | Warm / fresh wall | Wall ratio | Warm / fresh CPU | CPU ratio |
| --- | --- | --- | --- | --- |
| Argus | 1.11 / 1.25 | 0.888× [0.856, 0.936] | 1.20 / 1.29 | 0.930× [0.909, 0.945] |
| Rocinante | 1.26 / 1.40 | 0.894× [0.879, 0.900] | 1.38 / 1.49 | 0.927× [0.920, 0.939] |

The median warm Cargo phase alone took 665 ms and 796 ms respectively.
Both ratios still exceed the 0.80× target on both hosts. This comparison
includes multiple changes since the previous run and cannot attribute
the difference to any one of them.

### Planning checkpoint

The [consumer](../packages/isomer/src/Goals.integration.ts) requests
a bundle, a generator and a destination through the public declarations.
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

### Storage and worker experiments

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
proof of complete dependency discovery or descendant cleanup. Linux
enforcement on either architecture remains untested.

**Portable computation.** In a disposable [Wasmi](https://github.com/wasmi-labs/wasmi)
1.1.0 experiment each Mac evaluated integer multiplication in 256 fresh
stores. The harness refused eight modules with imports before instantiation,
disabled floating point, allowed no memories or tables and trapped an
infinite loop at a fuel budget of 10,000. These checks cover a candidate
for closed computations only. The later [worker](../packages/isomer/src/worker.rs)
adds one bounded memory for byte transfers. Publication remains with Blood.
