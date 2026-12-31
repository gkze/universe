# Isomer

Isomer is a durable, incremental computation engine for [Universe](../../).
Declare a typed value and its dependencies, then ask Isomer to plan, realize,
or verify it. Whenever Isomer reuses prior work, the result must be
observationally equivalent to an independent fresh evaluation.

Today, Isomer self-builds on ARM64 [macOS](https://www.apple.com/macos/),
generates its [TypeScript](https://www.typescriptlang.org/) bindings and
message decoders, executes bounded [WebAssembly](https://webassembly.org/)
transforms in an isolated worker, and plans macOS app bundles without running
unresolved host tools. See the [roadmap and measurements](../../docs/isomer.md)
for current numbers and [internals](internals.md) for implementation details.

## Motivation

Software construction, code generation, verification, environment assembly and
deployment all solve the same problem: compute outputs from inputs while
skipping work that cannot change the answer. In practice, repositories scatter
that logic across ad-hoc build scripts, tool-specific caches and implicit host
state—making stale hits, silent drift and host-dependent outputs hard to rule
out.

Isomer separates **declaration**, **planning**, **isolated execution**,
**content-addressed storage** and **live reconciliation** so each boundary is
independently verifiable:

- **Fail-closed reuse.** Scheduling never authorizes reuse, and a cache hit
  never authorizes a host change. Missing or damaged objects fail instead of
  falling back to an unverified checkout.
- **Demand-driven graphs.** Only demanded work contributes to a result and its
  recorded evidence; unselected branches and unreachable cycles do not run.
- **Incremental authority.** Native toolchains remain authoritative until a
  sealed provider proves clean equivalence on independent comparisons.

## Theory and prior art

Isomer models computation as a [five-operation candidate algebra](../../docs/isomer-algebra.md)
over immutable typed values and unforgeable capability grants: **Pure**
(deterministic values and transforms), **Bind** (dynamic demand), **Observe**
(capability-gated reads with validity conditions), **Run** (qualified isolated
execution) and **Reconcile** (live state verification and publication).

```mermaid
flowchart LR
  accTitle: Isomer architecture from declaration to verified result
  accDescr: Declarations flow through the client to the Blood planner and owner.
  decl["Declaration (Isomer.ts / Effect)"] --> client["Effect client (isomer CLI)"]
  client --> planner["Blood planner & owner"]
  planner -->|Inspect| plan["Typed plan (Pure / Observe / Isolate)"]
  planner -->|Realize| journal["Pinned journal & store"]
  journal --> worker["Isolated worker"]
  worker --> receipt["Verified artifact & receipt"]
  receipt -->|Reconcile| live["Live destination verification"]
```

Isomer synthesizes established incremental-computation and build-system theory:

| Prior art                                                                                                                                                           | Core idea adopted in Isomer                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| [Build Systems à la Carte](https://doi.org/10.1017/S0956796820000088) and [Adapton](https://matthewhammer.org/adapton/)                                             | Separate scheduling from reuse; evaluate only demanded branches and reject cycles only on the active path.    |
| [Shake](https://shakebuild.com/) and [rustc incremental queries](https://rustc-dev-guide.rust-lang.org/queries/incremental-compilation-in-detail.html)              | Validate dynamic dependencies in demand order so a changed selector never faults on an obsolete read.         |
| [Salsa backdating](https://salsa-rs.github.io/salsa/reference/algorithm.html) and [Bazel Skyframe](https://bazel.build/reference/skyframe)                          | Track verification separately from value change to prune downstream work (early cutoff) when outputs match.   |
| [Buck2 dynamic dependencies](https://buck2.build/docs/rule_authors/dynamic_dependencies/) and [query views](https://buck2.build/docs/concepts/buck_query_language/) | Let declared discovery outputs select later work while keeping declared, configured and trace views distinct. |
| [Nix store objects](https://nix.dev/manual/nix/stable/store/store-object) and [Tangram](https://www.tangram.dev/)                                                   | Pin resolution separately from realization and address artifacts and runtime closures by content digest.      |

## Build and verify

You need an ARM64 Mac with [Xcode](https://developer.apple.com/xcode/) and
[mise](https://mise.jdx.dev). Run [development setup](../../README.md#development-setup)
once in a fresh checkout; it builds Isomer and puts `isomer` on `PATH` anywhere
in the repository.

| Task                                                                 | Command                       |
| -------------------------------------------------------------------- | ----------------------------- |
| Build the native engine and check generated bindings without editing | `mise run isomer:build`       |
| Regenerate bindings after changing the native interface              | `mise run isomer:bindings`    |
| Run unit, planning, shared-evaluation and owner-recovery tests       | `mise run isomer:integration` |
| Compare warm Isomer products against isolated clean rebuilds         | `mise run isomer:qualify`     |

Additional measurement and domain suites (`granularity`, `link`, `warm`,
`transitions`, `oxlint-effect`, `shadow`, `filter`, `tcc`, `generator`,
`antfly`) live under `isomer:*` in [`mise.toml`](../../mise.toml). See
[native build reuse](internals.md#native-build-reuse) for the inputs and
outputs checked before reusing a build.

## Evaluate a named goal

Inspect [Isomer's own declarations](Isomer.ts) or
[Meerkat's app target](../meerkat/Isomer.ts) from the repository root without
building either one:

```sh
isomer build -p packages/isomer -i
isomer appExecutable -p packages/meerkat -i
```

When neither `--project` (`-p`) nor `--tree` (`-t`) is given, `isomer` reads
`Isomer.ts` in the current directory. From [this directory](./):

```sh
isomer build --check --metrics
isomer bindings --check --metrics
```

- `--inspect` (`-i`) prints the goal kind and declaration evidence without running.
- Omit `-i` to return planned steps, required tools and invocations.
- `--state` (`-s`) accepts an absolute private directory to realize a supported
  goal (such as `license`).
- `--revision` (`-r`) pins a prior realization; [admission checks](internals.md#load-a-declaration)
  reject any changed declaration, engine, proposal or input before reusing work.
- `--tree` (`-t`) realizes from a verified directory digest already in the
  private store instead of a checkout (see [Project.integration.ts](src/Project.integration.ts)):

```sh
isomer license --tree "$tree" --state "$state"
```

The [client](src/Client.ts) expands the verified tree into a fresh private
directory and removes it on exit, failing closed on missing or corrupt objects.
Bootstrap goals (`build`, `bindings`) run only in the provider's own project.

## Run the standalone text goal

After `mise run isomer:build`, the standalone native engine sits at
`packages/isomer/.build/current/engine`. Feed UTF-8 text on standard input with
an absolute private state directory:

```sh
printf 'hello' | packages/isomer/.build/current/engine text /path/to/private/state
```

The first call stores the file and trace under their content hashes and prints
the validated plan as JSON (`"kind": "File"`, `"requirement": "Pure"`). Repeat
calls verify both objects against the committed record and fail on corruption
([Standalone.integration.ts](src/Standalone.integration.ts)).

```mermaid
flowchart TD
  accTitle: What happens on two identical text requests
  accDescr: Both runs plan the text. Only the first writes objects.
  plan["Plan the text hello"] --> lookup{"Saved result?"}
  lookup -->|First run| save["Store file and trace"]
  lookup -->|Second run| verify["Verify both objects"]
  save --> reply["Return plan"]
  verify -->|Match| reply
  verify -->|Damaged| fail["Storage error"]
```

## Run a transform

The same engine runs an integer-only [WebAssembly](https://webassembly.org/)
module (no imports, exporting `memory` and `transform(i32) -> i32`, 64 KiB
limit on module, input and output) inside a restricted worker. Pass a JSON
request with separate canonical absolute paths for the state and input
directories:

```json
{
  "Transform": {
    "tool": "tool.wasm",
    "source": "source",
    "destination": "dist"
  }
}
```

```sh
packages/isomer/.build/current/engine transform \
  /path/to/private/state /path/to/inputs < request.json
```

Repeat runs with identical inputs return `"reused": true`; editing the
destination fails verification without overwriting the edit. See
[work.blood](src/work.blood), [worker.rs](src/worker.rs),
[Standalone.integration.ts](src/Standalone.integration.ts),
[Requests.ts](src/Requests.ts), [journal commands](internals.md#evaluation-boundary)
and the [runtime contract](../../docs/isomer-design.md#one-executable-per-host).

## Measure binding reuse

Isomer generates [Native.ts](src/Native.ts) and [Schema.ts](src/Schema.ts) from
its [Blood](https://blood-lang.org) [protocol definitions](src/protocol.blood).
Run `mise run isomer:bindings` after protocol edits, or
`isomer build -p packages/isomer -f` to regenerate both files without loading
an older schema.

Run `bindings` twice without edits to verify warm reuse:

```sh
isomer bindings -p packages/isomer -c -m
```

On the second run, `projections` reports `reused: true` and `written: false`
for both `service` and `schema`:

```json
[
  { "kind": "service", "reused": true, "written": false },
  { "kind": "schema", "reused": true, "written": false }
]
```

Add `--fresh` (`-f`) to force regeneration, use `build` to include native
compilation, or run `mise run isomer:warm` ([Warm.integration.ts](src/Warm.integration.ts))
for paired timing comparisons ([metrics guide](internals.md#read-the-build-metrics)).

## Plan a computation

Declare project targets in `Isomer.ts` at the owning package root
([Domain.integration.ts](src/Domain.integration.ts),
[Meerkat's manifest](../meerkat/Isomer.ts),
[Meerkat's integration test](../meerkat/src/Isomer.integration.ts)). In trusted
TypeScript, compose artifacts with [Goals](src/Goals.ts), choose a
[request](src/Requests.ts) separately, and discover [Swift](https://www.swift.org/)
products explicitly via [SwiftDiscovery](src/SwiftDiscovery.ts) and
[SwiftPM](https://www.swift.org/documentation/package-manager/)
([SwiftExecutables.ts](../meerkat/src/SwiftExecutables.ts)).

With [Effect](https://effect.website), plan a macOS app bundle without
installing its bundler or compiling the app:

```ts
import { Files } from "@universe/isomer";
import { MacOS } from "@universe/isomer/Application";
import { evaluate } from "@universe/isomer/Client";
import { plan } from "@universe/isomer/Requests";
import { Swift } from "@universe/isomer/Swift";
import { Effect } from "effect";

const app = MacOS.application({
  bundler: Files.requiredTool("bundle"),
  executable: Swift.executable({
    package: "Examples/Clock",
    kind: "Product",
    name: "Clock App",
  }),
  resources: Files.tree({ LICENSE: Files.source("Examples/Clock/LICENSE") }),
});

const mac = { execution: "MacOSARM64", target: "MacOSARM64" } as const;
const steps = app.pipe(
  Effect.flatMap((tree) => evaluate(plan(tree, mac))),
  Effect.map((result) => result.steps),
);
```

```mermaid
flowchart BT
  accTitle: Inputs to the proposed clock app
  accDescr: Each invocation connects a tool and an input directory.
  swift["1 · swift"] --> executable["3 · Clock App"]
  workspace["2 · Examples/Clock"] --> executable
  license["4 · LICENSE"] --> resources["5 · Resources"]
  executable --> inputs["6 · Bundle inputs"]
  resources --> inputs
  inputs --> app["7 · App bundle"]
  bundler["0 · bundle"] --> app
```

`Pending` identities mark inputs the [planner](src/plan.blood) has not yet
observed (such as `Files.source(...)` before reading disk, unlike literal
`Files.text(...)`). [Adapter.integration.ts](src/Adapter.integration.ts) checks
these graphs and verifies that realization fails closed with `Unavailable`. See
[cross-platform planning](../../docs/isomer-design.md#plan-a-generator-for-another-platform)
for machine-compatibility checks.

## How reuse works

The [rule evaluator](src/evaluate.blood) tracks dynamic dependencies in demand
order and applies early cutoff (backdating). If a selector switches from file A
to file B while both exist, the child reads B and replaces its dependency edge
from A to B, while a parent that only checks file existence reuses its cached
answer.

```mermaid
flowchart LR
  accTitle: Dynamic dependency replacement with early cutoff
  accDescr: Switching from A to B updates the child edge while the parent reuses.
  sel["Selector: A → B"] --> child["Child: read B (replace dep A → B)"]
  child -->|"Exists = true (unchanged)"| parent["Parent: reuse cached answer"]
```

Starting with A selected and both files present, the
[executable model](src/evaluation.qnt) checks every transition:

| Change                   | File check                             | Parent    |
| ------------------------ | -------------------------------------- | --------- |
| Edit B                   | Reuse                                  | Reuse     |
| Edit A                   | Read A again                           | Reuse     |
| Select B                 | Read B and replace the dependency on A | Reuse     |
| Delete A                 | Report that A is missing               | Recompute |
| Ask whether A is missing | Reuse                                  | Recompute |

Verify the [Lean 4](https://lean-lang.org/) proof of tracked rule-tree reuse
([Reuse.lean](src/Reuse.lean), exercised by
[Coordinator.integration.ts](src/Coordinator.integration.ts)) and the
[Quint](https://quint-lang.org) models:

```sh
lean -j1 -DwarningAsError=true packages/isomer/src/Reuse.lean
lean -j1 -DwarningAsError=true --run packages/isomer/src/Reuse.lean
quint test --backend=typescript --seed=42 --max-samples=2000 packages/isomer/src/evaluation.qnt
quint test --backend=typescript packages/isomer/src/computation.qnt
quint test --backend=typescript packages/isomer/src/intent.qnt
```

For failure handling and design boundaries, see the
[evaluation contract](internals.md#evaluation-contract),
[domain audit](../../docs/isomer-domains.md) and
[design study](../../docs/isomer-design.md).
