# Isomer

Isomer is an experimental engine for incremental computation in
[Universe](../../). Describe a result and its dependencies, then ask
Isomer to plan or realize it. When Isomer reuses work, the result must
agree with a fresh evaluation.

**Today, Isomer builds itself on [macOS](https://www.apple.com/macos/).**
The build generates [TypeScript](https://www.typescriptlang.org/) code
to call the native library and decode replies. If you add a field to a reply
without changing the function signature, Isomer can regenerate the decoder
and reuse the code that calls the library.

You can also [plan a macOS app](#plan-a-computation) and inspect both
tools and their inputs. Isomer currently refuses to compile or package it.
The [roadmap and measurements](../../docs/isomer.md) cover what comes
next and how much time reuse saves so far.

Choose a starting point based on what you want to see.

- [Run one executable](#run-the-standalone-text-goal) and inspect what
  survives a restart.
- [Run a transform](#run-a-transform) with an explicit tool and input file.
- [Repeat a build check](#measure-binding-reuse) to see which work Isomer skips.
- [Plan an app](#plan-a-computation) to see how a declaration becomes a graph.

## Build and verify

You'll need a Mac with [Xcode](https://developer.apple.com/xcode/) and
[mise](https://mise.jdx.dev). Run commands from the repository root.
In a fresh checkout, follow [development setup](../../README.md#development-setup)
once. It builds Isomer and installs the tools for the examples below.

| Task                                                                                                                                                                                                       | Command                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Build Isomer and check the generated files without editing them                                                                                                                                            | `mise run isomer:build`                                                                                                                 |
| Update the generated files after changing the native interface                                                                                                                                             | `mise run isomer:bindings`                                                                                                              |
| Test generation, planning, shared evaluation and [owner recovery](../../docs/isomer.md#storage-and-worker-experiments)                                                                                     | `mise run isomer:integration`                                                                                                           |
| Check [concurrent claims and crash recovery](tests/store_owner.rs) in a disposable store after the self-build                                                                                              | `cargo test --locked -p isomer-turso --test store_owner`                                                                                |
| Check the [generated MVCC service](src/mvcc_tests.blood) after the self-build with a fresh compiler database                                                                                               | `blood --db "${EMPTY_DB_DIR:?}" test isomer`                                                                                            |
| Reopen and write after killing the [production Blood owner](src/owner.blood) across `SIGKILL` and backup restore                                                                                           | `cargo test --locked -p isomer-turso --test store_owner -- --ignored --exact production_owner_rejects_future_format_and_backup_restore` |
| Compare the results with an independent rebuild                                                                                                                                                            | `mise run isomer:qualify`                                                                                                               |
| Check [native rebuild boundaries](../../docs/isomer-incrementality.md#choose-ownership-per-dependency) in disposable projects                                                                              | `mise run isomer:granularity`                                                                                                           |
| Check [Swift linking after an archive restore](src/SwiftLink.integration.ts)                                                                                                                               | `mise run isomer:link`                                                                                                                  |
| Compare [engine edits and reverts](src/Transitions.integration.ts) with clean builds                                                                                                                       | `mise run isomer:transitions`                                                                                                           |
| Check [wrapper installation and Cargo reuse](../../apps/cli-universe/src/Isomer.integration.ts)                                                                                                            | `mise run isomer:oxlint-effect`                                                                                                         |
| Reproduce the [rejected package prediction](../../apps/cli-universe/src/IsomerShadow.integration.ts) and [paired timings](../../apps/cli-universe/src/IsomerTiming.ts) while the owner builds every sample | `mise run isomer:shadow`                                                                                                                |
| Exercise the [filter tests and extension](../meerkat/src/Filter.integration.ts) in private copies                                                                                                          | `mise run isomer:filter`                                                                                                                |
| Verify [shared SwiftPM work](src/Privacy.integration.ts) with [a prefilled offline cache](../../docs/isomer-incrementality.md#choose-ownership-per-dependency)                                             | `mise run isomer:tcc`                                                                                                                   |
| Compare [OpenAPI data installations](../../apps/cli-universe/src/IsomerGenerator.integration.ts) across specification edits                                                                                | `mise run isomer:generator`                                                                                                             |
| Check the [Antfly SDK](../antfly/SDK.md) against `ANTFLY_OPENAPI_SPEC` and an offline consumer                                                                                                             | `mise run isomer:antfly`                                                                                                                |

The transition experiment alternates between two source states. Set
`ISOMER_TRANSITION_CASE=novel` to evict the edit with a third state
before each timed arm. This measures a miss and a subsequent revert
separately. Both variants run 15 pairs by default. Reserve the longer
`ISOMER_TRANSITION_PAIRS=31` run for an inconclusive comparison.
After timing, the test adds a function to the entry point without
changing the command's exit status. It compares both linked images and
the header with independent builds after the addition and its revert.

These [tasks](../../mise.toml) use [Bun](https://bun.sh) and the native
build in this checkout. Keep inputs stable while a build runs and restart long-running
clients after changing the native interface. The
[build guide](internals.md#native-build-reuse) explains which source files,
tools and outputs Isomer checks before reusing a previous build.

## Evaluate a named goal

From the repository root, inspect [Isomer's own declarations](Isomer.ts)
or a [second project's app target](../meerkat/Isomer.ts) without building
either one.

```sh
bun --no-install packages/isomer/src/Bin.ts build -p packages/isomer -i
bun packages/isomer/src/Bin.ts appExecutable -p packages/meerkat -i
```

The name selects an export. With neither `--project` (`-p`) nor `--tree`
(`-t`), the command looks for `Isomer.ts` in the current directory.
To build and check the generated files, then check the bindings
separately, run these commands from
[this directory](./).

```sh
bun --no-install src/Bin.ts build --check --metrics
bun --no-install src/Bin.ts bindings --check --metrics
```

The [loader](internals.md#load-a-declaration) accepts a small set of pure
expressions. `--inspect` (`-i`) returns the goal kind and declaration
evidence. Omit `-i` on the second command to see the required tool,
workspace and invocation in the plan. An absolute `--state` path requests
realization with inputs relative to the project. Try that with the
`license` export. The app executable still has unresolved requirements.

To repeat a named artifact from a trusted, stable checkout, save the
`revision` from its successful realization. Pass the entire value with
`--revision` (`-r`) and `--state` on subsequent runs. The [admission
checks](internals.md#load-a-declaration) reject a different declaration,
engine, proposal or captured input before queuing or reusing a job.
A different checkout or empty state directory is fine. The project files
must still be readable. Keep the first checkout stable because edits that
revert between reads can fool an unpinned capture. Treat the revision as
one trusted value and keep the installed tools stable throughout.

To start from a trusted directory artifact already in the private store,
pass its `artifact` digest with `--tree` (`-t`) in place of `--project`.
For example, given a tree containing a project's `Isomer.ts`, helpers,
configuration and license, run this command from the repository root.

```sh
bun --no-install packages/isomer/src/Bin.ts license \
  --tree "$tree" --state "$state"
```

The [client](src/Client.ts) expands the entire verified tree in a fresh
private directory and removes the copy when the evaluation ends. Missing
or corrupt objects fail even on a warm hit. There is no checkout fallback.
Use `--revision` as well to require a particular declaration and job.
The returned `tree` identifies the full input. Two trees can produce the
same revision when only an unused sibling differs. See the
[executable example](src/Project.integration.ts) for construction from
trusted literals. The digest must come from a trusted source. Hashing
a changing checkout cannot establish that its files coexisted.

The two bootstrap declarations can run the
native build or generator only in the provider's own project. Here
`--check` protects the generated source files. It still allows building.

## Run the standalone text goal

On ARM64 macOS, build once and copy the executable into an empty directory.
The following example feeds it the same text in two separate processes.

```sh
mise run isomer:build
demo=$(mktemp -d)
cp packages/isomer/.build/current/engine "$demo/isomer"
(
  cd "$demo" || exit 1
  mkdir -m 700 state
  printf 'hello' | env -i PATH='' ./isomer text "$(pwd -P)/state" > first.json
  printf 'hello' | env -i PATH='' ./isomer text "$(pwd -P)/state" > second.json
  cmp first.json second.json && cat second.json
)
```

If the plans match, `cmp` stays silent and `cat` prints the second plan.
Look for `"kind":"File"` and `"requirement":"Pure"` in `Success.steps[0]`.
The text itself supplies everything the planner needs. Try changing only
the second input to `'hello!'` and `cmp` will report a difference.

Use a private directory owned by the current user. The command reads UTF-8
until EOF, preserves whitespace and prints the validated plan as JSON.
The first call stores the file and its trace under their content hashes.
The second verifies both against the committed record. A corrupt object
causes a storage error. The [standalone test](src/Standalone.integration.ts)
checks this behavior against the [client](src/Client.ts).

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

The same binary accepts a [WebAssembly](https://webassembly.org/) tool
and one input file. Use the directory from the text example. The following
bytes encode the [test module](src/Standalone.integration.ts). It changes
the first byte to `A`.

```sh
mkdir -p "$demo/inputs"
xxd -r -p > "$demo/inputs/tool.wasm" <<'HEX'
0061736d0100000001060160017f017f030201000503010001071602066d656d
6f72790200097472616e73666f726d00000a0e010c00410041c1003a000020000b
HEX
printf 'hello' > "$demo/inputs/source"
root=$(cd "$demo" && pwd -P)
env -i PATH='' "$root/isomer" transform "$root/state" "$root/inputs" <<'JSON'
{"Transform":{"tool":"tool.wasm","source":"source","destination":"dist"}}
JSON
```

Read `output` under the receipt's `destination`. Repeat the command with
the same inputs and look for `"reused":true`. If you edit the destination,
verification fails and leaves the edit intact. Keep the private state
directory separate from the source directory. Use canonical absolute paths.

The [bundled program](src/Declare.ts) builds the proposal. The
[owner](src/work.blood) saves the inputs and starts a restricted copy of
the executable for the tool. The [interpreter](src/worker.rs) accepts
integer-only modules with no imports. Export `memory` and
`transform(i32) -> i32`. Input begins at offset zero. The argument is the
input length and the return value is the output length at the same offset.
The module, input and output each have a 64 KiB limit. General native tools
and user JavaScript remain outside this [runtime contract](../../docs/isomer-design.md#one-executable-per-host).

For an existing [plan](src/Requests.ts), call
`evaluate(realize(goal, { state, sources }))` to run a supported file,
tree or transform and get a receipt. The [journal commands](internals.md#evaluation-boundary)
let a separate process finish admitted work.

## Measure binding reuse

The two generated files are called _bindings_. [Native.ts](src/Native.ts)
lets the client call the native library. [Schema.ts](src/Schema.ts)
validates the messages they exchange. Change the [Blood](https://blood-lang.org)
types and their [export list](src/protocol.blood), then run
`mise run isomer:bindings`. If a binding check reports a missing reply or
an invalid session after an upgrade, run `mise run isomer:build` to replace
the older engine and check both modules. If the client cannot load an older
generated schema,
run `bun packages/isomer/src/Bin.ts build -p packages/isomer -f` to regenerate
both files without importing them. Each file identifies its source,
the SHA-256 of the generator input and the regeneration command.

Run this command twice without editing anything. The `bindings` command
checks **both** files against the active native build.

```sh
bun packages/isomer/src/Bin.ts bindings -p packages/isomer -c -m
```

Look at the `service` and `schema` entries in `projections`. The first run
may populate the cache. On the second, expect `reused: true` for each
entry. That means Isomer skipped generating the source. It still formatted,
linted and compared the result with the file on disk. If an input or reply
reaches the [worker's frame limit](internals.md#binding-generation), Isomer
runs that generator directly and reports `reused: false`.

For example, these two entries show that neither generator ran and
neither file changed.

```json
[
  { "kind": "service", "reused": true, "written": false },
  { "kind": "schema", "reused": true, "written": false }
]
```

For a comparison, add `--fresh` to force both generators to run. Use
`build` in place of `bindings` to include native compilation. The
[metrics guide](internals.md#read-the-build-metrics) explains how to tell
a skipped compiler invocation from a compiler using its own cache.

Use the [warm comparison](src/Warm.integration.ts) to measure complete
commands against direct generation. Run each workload separately on
an idle ARM64 Mac with the repository toolchain active.

```sh
mise run isomer:warm
ISOMER_WARM_TARGET=build mise run isomer:warm
```

The test checks reuse and output decisions. The last JSON record reports
the separate cost verdicts. Look for `wall.met` and `cpu.met` on each
workload. A passing test can still report a missed performance target.

## Plan a computation

Put named targets in `Isomer.ts` at the root of the project that owns them.
The [field survey example](src/Domain.integration.ts) combines a station
name and a file of notes in a directory. Isomer can realize that catalog.
The report also needs a tool called `summarize`. Its plan records the
requirement, and realization stops without looking on the host for a tool.

For an app, see [Meerkat's manifest](../meerkat/Isomer.ts) and
[how its caller binds the source root](../meerkat/src/Isomer.integration.ts).
The generated declarations use `Files.workspace(".")` for the package
beside the manifest.

In trusted TypeScript, compose immutable artifacts with
[Goals](src/Goals.ts). For example, a [directory](src/Declaration.ts)
supports `tree.pipe((value) => materialize(value, "out"))`. Choose a
[request](src/Requests.ts) separately. The restricted manifest language
accepts neither user functions nor pipelines.

For a trusted [Swift](https://www.swift.org/) package,
[SwiftDiscovery](src/SwiftDiscovery.ts)
runs [SwiftPM](https://www.swift.org/documentation/package-manager/)
explicitly via `swiftExecutables(directory, "check" | "write")`
before using [generated names](../meerkat/src/SwiftExecutables.ts). The inventory digest covers sorted product
and target names. Changing the generated recipe can change the declaration
digest even when the names stay the same. Neither digest establishes
native source membership, flags or dependencies. Use `products.meerkat`
for the CLI and `targets.MeerkatApp` for the app executable.

What would it take to bundle an example clock with a license file?
The [Swift recipe](src/Swift.ts) selects the product. The
[application recipe](src/Application.ts) takes a bundler that expects
`executable` and `resources` as positional arguments. You can inspect
the graph without installing the bundler or creating the package. The
[Effect](https://effect.website) [client](src/Client.ts) turns it into
a plan, and [Effected](https://github.com/spencerbeggs/effected) supplies
the Bun services that the client needs. Paste the whole block into your
terminal after setup.

```sh
bun --no-install --cwd packages/isomer - <<'TS'
import { MacOS } from "@universe/isomer/Application";
import { evaluate } from "@universe/isomer/Client";
import { Files } from "@universe/isomer";
import { plan } from "@universe/isomer/Requests";
import { Swift } from "@universe/isomer/Swift";
import { Console, Effect } from "effect";
import { Command } from "effect/cli";
import * as Script from "effected/bun/runtime";

const app = MacOS.application({
  bundler: Files.requiredTool("bundle"),
  executable: Swift.executable({
    package: "Examples/Clock",
    kind: "Product",
    name: "Clock App",
  }),
  resources: Files.tree({ LICENSE: Files.source("Examples/Clock/LICENSE") }),
});

const mac = { execution: "MacOSARM64", target: "MacOSARM64" };
const goal = app.pipe(Effect.map((tree) => plan(tree, mac)));
const inspect = Command.make("inspect", {}, () =>
  goal.pipe(
    Effect.flatMap((request) => evaluate(request)),
    Effect.flatMap(({ steps }) => Console.table(steps)),
  ),
);
Script.main(import.meta, inspect);
TS
```

Read the table from the bottom up. Row 7 needs a bundler (row 0) and
an input tree (row 6). Follow the executable in that tree back to the
Swift tool and its workspace. Follow the resources back to the license.

```mermaid
flowchart BT
  accTitle: Inputs to the proposed clock app
  accDescr: Each invocation needs a tool and a directory of inputs.
  swift["1 · swift"] --> executable["3 · Clock App"]
  workspace["2 · Examples/Clock"] --> executable
  license["4 · LICENSE"] --> resources["5 · Resources"]
  executable --> inputs["6 · Bundle inputs"]
  resources --> inputs
  inputs --> app["7 · App bundle"]
  bundler["0 · bundle"] --> app
```

An identity of `Pending` means the [planner](src/plan.blood) doesn't yet
know the contents. It hasn't read the license or asked
[SwiftPM](https://www.swift.org/documentation/package-manager/) to find
the product. Try replacing `Files.source("Examples/Clock/LICENSE")` with
`Files.text("Example")`. The planner can now compute content hashes for
both the file and its directory. The executable and app remain pending.

Both recipes use `invoke` with a tool and an input tree. The
[adapter tests](src/Adapter.integration.ts) check these dependencies
and require realization to fail with `Unavailable`.
For a [cross-platform generator example](../../docs/isomer-design.md#plan-a-generator-for-another-platform),
see how the planner checks which machine can run a tool.

## How reuse works

The [rule evaluator](src/evaluate.blood) can choose dependencies while
it runs. Suppose a setting selects one of two files, A or B. One rule
reads the selected file. Its parent only needs to know whether it exists.

If both files exist, switching from A to B leaves the answer unchanged.
The parent can reuse its answer, but the selector must record that it now
depends on B. Otherwise, deleting B could go unnoticed.

The [executable model](src/evaluation.qnt) calls the file check the
_child_ and the step that uses its answer the _parent_. The parent can
also ask the opposite question, _Is the file missing?_ Each row starts
with A selected and both files present.

| Change                   | File check                             | Parent    |
| ------------------------ | -------------------------------------- | --------- |
| Edit B                   | Reuse                                  | Reuse     |
| Edit A                   | Read A again                           | Reuse     |
| Select B                 | Read B and replace the dependency on A | Reuse     |
| Delete A                 | Report that A is missing               | Recompute |
| Ask whether A is missing | Reuse                                  | Recompute |

Check the [Lean 4](https://lean-lang.org/) proof from the repository root.
The second command emits the examples used by the [coordinator test](src/Coordinator.integration.ts).

```sh
lean -j1 -DwarningAsError=true packages/isomer/src/Reuse.lean
lean -j1 -DwarningAsError=true --run packages/isomer/src/Reuse.lean
```

The [proof](src/Reuse.lean) covers successful tracked rule trees under
one coherent revision per request. It includes replacement of demanded
evidence. See the [assumptions and limits](internals.md#evaluation-contract)
before applying the result to native execution.

Run the model with [Quint](https://quint-lang.org) to check these cases
against a fresh evaluation, even without a native build. The same command
checks [bounded models](internals.md#model-and-worker-experiments) of worker
ownership, storage, native restoration and linking. The other two commands
exercise candidate effect contracts and destination recovery. Only the cache simulation
uses the sample count.

```sh
quint test --backend=typescript --seed=42 --max-samples=2000 packages/isomer/src/evaluation.qnt
quint test --backend=typescript packages/isomer/src/computation.qnt
quint test --backend=typescript packages/isomer/src/intent.qnt
```

The [evaluation contract](internals.md#evaluation-contract) explains how
Isomer handles missing inputs, failed reads and interrupted work. The
[domain audit](../../docs/isomer-domains.md) explains how to add recipes
and where artifact planning still differs from rule evaluation. The
[design study](../../docs/isomer-design.md) explains what a worker must
prove before Isomer can trust it to execute a plan.
