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
build in this checkout. A [standalone executable](../../docs/isomer-design.md#one-executable-per-host)
is planned. Keep inputs stable while a build runs and restart long-running
clients after changing the native interface. The
[build guide](internals.md#native-build-reuse) explains which source files,
tools and outputs Isomer checks before reusing a previous build.

## Measure binding reuse

The two generated files are called *bindings*. [Native.ts](src/Native.ts)
lets the client call the native library. [Schema.ts](src/Schema.ts)
describes the messages they exchange.

Run this command twice without editing anything. The `schema` command
checks **both** files against the active native build.

```sh
bun packages/isomer/src/Bin.ts schema --check --metrics
```

Look at the `service` and `schema` entries in `projections`. The first run
may populate the cache. On the second, expect `reused: true` for each
entry. That means Isomer skipped generating the source. It still formatted,
linted and compared the result with the file on disk.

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

An identity of `Pending` means the [planner](src/plan.blood) doesn't yet
know the contents. It hasn't read the license or asked
[SwiftPM](https://www.swift.org/documentation/package-manager/) to find
the product. Try replacing `Files.source("packages/meerkat/LICENSE")` with
`Files.text("Example")`. The planner can now compute content hashes for
both the file and its directory. The executable and app remain pending.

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
