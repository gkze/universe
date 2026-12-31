/**
 * Exercise named evaluation against a TreeV1 supplied by the caller. Client
 * builds trusted fixtures from literals. The CLI must verify every member
 * before handing the selected declaration to native admission.
 */
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Schema } from "effect";
import { plan, realize } from "#Requests";
import { ChildProcess } from "effect/process";
import { Files } from "#Goals";
import { Receipt } from "#Schema";
import { Run } from "effected/commands/Run";
import { evaluate } from "#Client";
import { expect } from "bun:test";

const recipe = 'import { entry } from "#Helper"; export const packageFile = entry;';
const config = JSON.stringify({ imports: { "#Helper": "./src/Input.ts" } });
const helper =
  'import { Files } from "@universe/isomer"; export const entry = Files.source("notes");';
const delivery = Schema.Struct({ revision: Schema.NonEmptyString, result: Receipt });
const selection = Schema.Struct({ ...delivery.fields, tree: Schema.String });
const tree = (notes: string, sibling: string) =>
  Files.tree({
    "Isomer.ts": Files.text(recipe),
    "package.json": Files.text(config),
    src: Files.tree({ "Input.ts": Files.text(helper) }),
    notes: Files.text(notes),
    unrelated: Files.text(sibling),
  });

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const state = yield* Testing.temporaryDirectory;
  const sources = yield* Testing.temporaryDirectory;
  const command = (...args: string[]) =>
    ChildProcess.make(process.execPath, [`${import.meta.dir}/Bin.ts`, "packageFile", ...args], {
      cwd: sources,
      stdin: "ignore",
      extendEnv: true,
    });
  const prepare = Effect.fn(function* (notes: string, sibling: string) {
    const goal = plan(tree(notes, sibling), { execution: "MacOSARM64", target: "MacOSARM64" });
    const { artifact } = yield* evaluate(realize(goal, { state, sources }));
    const run = (...flags: string[]) => command("-t", artifact, "-s", state, ...flags);
    return { artifact, run };
  });
  const object = (value: string) => `${state}/sha256-${Bun.SHA256.hash(value, "hex")}`;
  return { fs, sources, state, command, object, prepare, ...(yield* prepare("one", "unused")) };
});

const checkout = Effect.fn(function* ({ fs, sources, command }: Effect.Success<typeof fixture>) {
  yield* fs.makeDirectory(`${sources}/src`);
  yield* fs.writeFileString(`${sources}/src/Input.ts`, helper);
  yield* fs.writeFileString(`${sources}/Isomer.ts`, recipe);
  yield* fs.writeFileString(`${sources}/package.json`, config);
  yield* fs.writeFileString(`${sources}/notes`, "one");
  return yield* Run.json(command("-s", yield* Testing.temporaryDirectory), delivery);
});

Testing.effect("a trusted tree gives the same initial revision as an independent checkout", () =>
  Effect.gen(function* () {
    const project = yield* fixture;
    const first = yield* Run.json(project.run(), selection);
    expect(first.tree).toBe(project.artifact);
    expect(first.result.reused).toBe(false);
    expect(yield* checkout(project)).toEqual({ revision: first.revision, result: first.result });
    yield* project.fs.writeFileString(`${project.sources}/notes`, "two");
    const sibling = yield* project.prepare("one", "different");
    const replay = yield* Run.json(sibling.run("-r", first.revision), selection);
    expect(replay.tree).not.toBe(first.tree);
    expect(replay.result).toEqual({ ...first.result, reused: true });
  }),
);

Testing.effect("a different tree cannot bypass a valid revision before or after a warm hit", () =>
  Effect.gen(function* () {
    const { run, prepare } = yield* fixture;
    const first = yield* Run.json(run(), selection);
    const changed = yield* prepare("two", "unused");
    const refused = Run.exitCode(changed.run("--revision", first.revision));
    expect(yield* refused).not.toBe(0);
    const next = yield* Run.json(changed.run(), selection);
    expect(next.result.reused).toBe(false);
    expect(next.revision).not.toBe(first.revision);
    expect(yield* refused).not.toBe(0);
    expect((yield* Run.json(changed.run("-r", next.revision), selection)).result.reused).toBe(true);
  }),
);

Testing.effect(
  "a tree requires state and excludes a checkout, inspection and bootstrap flags",
  () =>
    Effect.gen(function* () {
      const { sources, artifact, command, run } = yield* fixture;
      const bare = ["--tree", artifact];
      for (const attempt of [
        command(...bare),
        run("-p", sources),
        run("-i"),
        run("-f"),
        run("-c"),
        command(...bare, "-s", yield* Testing.temporaryDirectory),
      ]) {
        expect(yield* Run.exitCode(attempt)).not.toBe(0);
      }
    }),
);

Testing.effect("a missing unselected member blocks the first realization", () =>
  Effect.gen(function* () {
    const { fs, object, run } = yield* fixture;
    const missing = object("unused");
    yield* fs.remove(missing);
    const failure = yield* Effect.flip(Run.text(run()));
    expect(failure.stdout).toContain("EvaluationError: Storage");
    yield* fs.writeFileString(missing, "unused");
    expect((yield* Run.json(run(), selection)).result.reused).toBe(false);
  }),
);

Testing.effect("warm hits recheck the root, helper, selected and unselected members", () =>
  Effect.gen(function* () {
    const { fs, state, object, artifact, run } = yield* fixture;
    const first = yield* Run.json(run(), selection);
    const check = Run.text(run("-r", first.revision));
    const files = [object("unused"), object("one"), object(helper), `${state}/sha256-${artifact}`];
    yield* Effect.forEach(files, (file) =>
      Effect.gen(function* () {
        const prior = yield* fs.readFile(file);
        yield* fs.writeFile(file, new Uint8Array(prior.length));
        expect((yield* Effect.flip(check)).stdout).toContain("EvaluationError: Storage");
        yield* fs.writeFile(file, prior);
      }),
    );
    expect((yield* Run.json(run(), selection)).result.reused).toBe(true);
  }),
);
