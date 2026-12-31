/**
 * Let a field survey project declare its own catalog in the restricted
 * language. Exercise the public CLI, with an independent state directory
 * for comparison. An unprovided reporting tool must remain a requirement.
 */
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Schema } from "effect";
import { Proposal, Receipt, Step } from "#Schema";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { expect } from "bun:test";

const last = -1;
const recipe = `import { Files, invoke } from "@universe/isomer";
import { station } from "#Field";
export const catalog = Files.tree({ station, notes: Files.source("notes") });
export const report = invoke({
  tool: Files.requiredTool("summarize"), inputs: catalog,
  arguments: ["notes"], result: "Directory", targets: ["MacOSARM64"]
});`;
const helper =
  'import { Files } from "@universe/isomer"; export const station = Files.text("ridge");';
const delivery = Schema.Struct({ revision: Schema.NonEmptyString, result: Receipt });
const inspection = Schema.Struct({
  result: Schema.Struct({ proposal: Proposal, steps: Schema.Array(Step) }),
});

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* Testing.temporaryDirectory;
  const state = yield* Testing.temporaryDirectory;
  const write = (path: string, value: string) => fs.writeFileString(`${root}/${path}`, value);
  yield* fs.makeDirectory(`${root}/src`);
  yield* Effect.all([
    write("package.json", JSON.stringify({ imports: { "#Field": "./src/Field.ts" } })),
    write("src/Field.ts", helper),
    write("Isomer.ts", recipe),
    write("notes", "mist"),
  ]);
  const run = (name: string, ...flags: string[]) =>
    ChildProcess.make(
      process.execPath,
      [`${import.meta.dir}/Bin.ts`, name, "--project", root, ...flags],
      { stdin: "ignore", extendEnv: true },
    );
  const catalog = (path: string) => Run.json(run("catalog", "--state", path), delivery);
  return { write, run, state, catalog, demand: catalog(state) };
});

Testing.effect("a survey tracks notes and station data separately from declaration evidence", () =>
  Effect.gen(function* () {
    const { write, demand, catalog } = yield* fixture;
    const first = yield* demand;
    expect(first.result.reused).toBe(false);
    expect((yield* demand).result).toEqual({ ...first.result, reused: true });
    yield* write("src/Field.ts", `${helper}\n// no consumer reads the helper as data`);
    const same = yield* demand;
    expect(same.revision).not.toBe(first.revision);
    expect(same.result).toEqual({ ...first.result, reused: true });
    const changes = [
      ["notes", "sun"],
      ["src/Field.ts", helper.replace("ridge", "valley")],
    ] as const;
    yield* Effect.forEach(changes, ([path, value]) =>
      Effect.gen(function* () {
        const before = yield* demand;
        yield* write(path, value);
        const changed = yield* demand;
        expect(changed.result.artifact).not.toBe(before.result.artifact);
        expect(changed.result.reused).toBe(false);
        const clean = yield* catalog(yield* Testing.temporaryDirectory);
        expect(changed).toEqual(clean);
      }),
    );
  }),
);

Testing.effect("a named requirement survives inspection but grants no reporting authority", () =>
  Effect.gen(function* () {
    const { run, state } = yield* fixture;
    const { result } = yield* Run.json(run("report"), inspection);
    expect(result.proposal.instructions[0]).toEqual({ RequiredTool: { name: "summarize" } });
    expect(result.steps.at(last)).toMatchObject({
      kind: "Directory",
      requirement: "Isolate",
      identity: "Pending",
    });
    const failure = yield* Effect.flip(Run.text(run("report", "--state", state)));
    expect(failure.stdout).toContain("EvaluationError: Unavailable");
  }),
);

Testing.effect(
  "invalid requirements and computed arguments cannot cross the project boundary",
  () =>
    Effect.gen(function* () {
      const { run, write } = yield* fixture;
      for (const [original, replacement] of [
        ["MacOSARM64", "LinuxARM64"],
        ["MacOSARM64", "Other"],
        ["summarize", "../outside"],
        ["inputs: catalog", "inputs: station"],
        ['tool: Files.requiredTool("summarize")', "tool: station"],
        ['["notes"]', "[station]"],
        ['["notes"]', "[,]"],
        ['["notes"]', '[...["notes"]]'],
        ['["notes"]', JSON.stringify(Array.from({ length: 4097 }, () => "x"))],
        ['result: "Directory"', 'result: "Tool"'],
        ["inputs: catalog", 'inputs: catalog, grant: "run"'],
        ["Files, invoke", "Files, invoke, Swift"],
        ["Files, invoke", "Files, invoke, bootstrap"],
      ] as const) {
        yield* write("Isomer.ts", recipe.replace(original, replacement));
        expect(yield* Run.exitCode(run("report"))).not.toBe(0);
      }
    }),
);
