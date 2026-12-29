# Isomer

Isomer is an experimental build engine for [Universe](../../). It tracks
what each build step actually used so it can skip work after an edit.
A build that reuses work must give the same result as a build from scratch.

**Today, Isomer builds itself on macOS.** As part of that build, it
generates [TypeScript](https://www.typescriptlang.org/) code to call its
native library and decode the replies. If you add a field to a reply
without changing the function signature, Isomer can regenerate the decoder
and reuse the code that calls the library.

You can also [plan a macOS app](#plan-a-computation) and inspect its
dependencies. The planner stops before compiling or packaging the app.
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

| Task | Command |
| --- | --- |
| Build Isomer and check the generated files without editing them | `mise run isomer:build` |
| Update the generated files after changing the native interface | `mise run isomer:bindings` |
| Test generation, planning and shared evaluation | `mise run isomer:integration` |
| Compare the results with an independent rebuild | `mise run isomer:qualify` |

These [tasks](../../mise.toml) use [Bun](https://bun.sh) and the native
build in this checkout. Keep inputs stable while a build runs and restart long-running
clients after changing the native interface. The
[build guide](internals.md#native-build-reuse) explains which source files,
tools and outputs Isomer checks before reusing a previous build.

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

For an existing [plan](src/Goals.ts), call
`evaluate(realize(goal, { state, sources }))` to run a supported file,
tree or transform and get a receipt. The [journal commands](internals.md#evaluation-boundary)
let a separate process finish admitted work.

## Measure binding reuse

The two generated files are called *bindings*. [Native.ts](src/Native.ts)
lets the client call the native library. [Schema.ts](src/Schema.ts)
validates the messages they exchange. Change the [Blood](https://blood-lang.org)
types and their [export list](src/protocol.blood), then run
`mise run isomer:bindings`. Each generated file identifies its source,
the SHA-256 of the generator input and the regeneration command.

Run this command twice without editing anything. The `schema` command
checks **both** files against the active native build.

```sh
bun packages/isomer/src/Bin.ts schema --check --metrics
```

Look at the `service` and `schema` entries in `projections`. The first run
may populate the cache. On the second, expect `reused: true` for each
entry. That means Isomer skipped generating the source. It still formatted,
linted and compared the result with the file on disk.

For example, these two entries show that neither generator ran and
neither file changed.

```json
[
  { "kind": "service", "reused": true, "written": false },
  { "kind": "schema", "reused": true, "written": false }
]
```

For a comparison, add `--fresh` to force both generators to run. Use
`build` in place of `schema` to include native compilation. The
[metrics guide](internals.md#read-the-build-metrics) explains how to tell
a skipped compiler invocation from a compiler using its own cache.

## Plan a computation

What would it take to bundle [Meerkat](../meerkat) with a license file?
The [declaration](src/Goals.ts) below describes the app. The
[Effect](https://effect.website) [client](src/Client.ts) turns it into
a plan, and [Effected](https://github.com/spencerbeggs/effected) supplies
the Bun services that the client needs. Paste the whole block into your
terminal after setup.

```sh
bun --no-install --cwd packages/isomer - <<'TS'
import { evaluate } from "@universe/isomer/Client";
import { Files, MacOS, Swift, plan } from "@universe/isomer/Goals";
import { Console, Effect } from "effect";
import { Command } from "effect/cli";
import * as Script from "effected/bun/runtime";

const app = MacOS.application({
  executable: Swift.package("packages/meerkat").product("MeerkatApp"),
  resources: Files.tree({ LICENSE: Files.source("packages/meerkat/LICENSE") }),
});

const goal = plan(app, { execution: "MacOSArm64", target: "MacOSArm64" });
const inspect = Command.make("inspect", {}, () =>
  evaluate(goal).pipe(Effect.flatMap(({ steps }) => Console.table(steps))),
);
Script.main(import.meta, inspect);
TS
```

Read the table from the bottom up. The app in row 3 depends on the
executable (row 0) and the resources directory (row 2). Follow the
directory's own dependency to find the license file (row 1).

```mermaid
flowchart BT
  accTitle: Inputs to the proposed Meerkat app
  accDescr: The license reaches the app through its resources directory.
  license["1 · LICENSE"] --> resources["2 · Resources"]
  executable["0 · MeerkatApp"] --> app["3 · App bundle"]
  resources --> app
```

An identity of `Pending` means the [planner](src/plan.blood) doesn't yet
know the contents. It hasn't read the license or asked
[SwiftPM](https://www.swift.org/documentation/package-manager/) to find
the product. Try replacing `Files.source("packages/meerkat/LICENSE")` with
`Files.text("Example")`. The planner can now compute content hashes for
both the file and its directory. The executable and app remain pending.
For a [cross-platform generator example](../../docs/isomer-design.md#plan-a-generator-for-another-platform),
see how the planner checks which machine can run a tool.

## How reuse works

Suppose a setting selects one of two files, A or B. A build step reads
the selected file. The next step only needs to know whether it exists.

If both files exist, switching from A to B leaves the answer unchanged.
The second step can reuse its answer, but the first must record that it
now depends on B. Otherwise, deleting B could go unnoticed.

The [executable model](src/evaluation.qnt) calls the file check the
*child* and the step that uses its answer the *parent*. The parent can
also ask the opposite question, *Is the file missing?* Each row starts
with A selected and both files present.

| Change | File check | Parent |
| --- | --- | --- |
| Edit B | Reuse | Reuse |
| Edit A | Read A again | Reuse |
| Select B | Read B and replace the dependency on A | Reuse |
| Delete A | Report that A is missing | Recompute |
| Ask whether A is missing | Reuse | Recompute |

Run the model with [Quint](https://quint-lang.org) to check these cases
against a fresh evaluation, even without a native build.

```sh
quint test --backend=typescript --seed=42 --max-samples=2000 packages/isomer/src/evaluation.qnt
```

The [evaluation contract](internals.md#evaluation-contract) explains how
Isomer handles missing inputs, failed reads and interrupted work. The
[design study](../../docs/isomer-design.md) explains what a worker must
prove before Isomer can trust it to execute a plan.
