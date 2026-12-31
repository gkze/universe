/**
 * Exercise the public eval command from an unrelated directory. Change the
 * project graph, observe the exact declaration evidence and check refusals
 * before granting the engine a private source-delivery request.
 */
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Schema } from "effect";
import { Admission } from "#Schema";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { expect } from "bun:test";

const command = (root: string, name: string, ...flags: string[]) =>
  ChildProcess.make(
    process.execPath,
    [`${import.meta.dir}/Bin.ts`, name, "--project", root, ...flags],
    { stdin: "ignore", extendEnv: true },
  );

const description = Schema.Struct({
  digest: Schema.NonEmptyString,
  goal: Schema.String,
  evidence: Schema.Struct({ files: Schema.Record(Schema.String, Schema.String) }),
});
const inspect = (root: string, name: string) =>
  Run.json(command(root, name, "--inspect"), description);
const input = 'import { Files } from "@universe/isomer";';
const recipe = 'import { entry } from "#Helper"; export const packageFile = entry;';
const source = (path: string) => `${input} export const entry = Files.source("${path}");`;

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* Testing.temporaryDirectory;
  const write = (file: string, text: string) => fs.writeFileString(`${root}/${file}`, text);
  const configure = (target: string) =>
    write("package.json", JSON.stringify({ imports: { "#Helper": target } }));
  yield* fs.makeDirectory(`${root}/src`);
  yield* configure("./src/Input.ts");
  yield* write("Isomer.ts", recipe);
  yield* write("src/Input.ts", source("notes"));
  return { fs, root, write, configure, read: inspect(root, "packageFile") };
});

Testing.effect(
  "moving the checkout preserves identity and changing a helper or alias invalidates it",
  () =>
    Effect.gen(function* () {
      const { read, write, configure } = yield* fixture;
      const before = yield* read;
      const other = yield* fixture;
      expect(yield* other.read).toEqual(before);
      yield* write("src/Input.ts", source("other"));
      const changed = yield* read;
      expect(changed.digest).not.toBe(before.digest);
      yield* write("src/Other.ts", source("other"));
      yield* configure("./src/Other.ts");
      expect((yield* read).digest).not.toBe(changed.digest);
    }),
);

Testing.effect("inspection is pure and delivery resolves sources beside the declaration", () =>
  Effect.gen(function* () {
    const { root, fs, read, write } = yield* fixture;
    expect((yield* read).goal).toBe("File");
    yield* write("notes", "project input");
    const state = yield* Testing.temporaryDirectory;
    const run = command(root, "packageFile", "--state", state);
    const result = yield* Run.json(
      run,
      Schema.Struct({ result: Schema.Struct({ artifact: Schema.String }) }),
    );
    expect(result.result.artifact).not.toBe("");
    expect(yield* Run.exitCode(command(root, "missing"))).not.toBe(0);
    expect(yield* fs.exists(`${root}/.build`)).toBe(false);
  }),
);

const delivery = Schema.Struct({
  revision: Schema.NonEmptyString,
  result: Schema.Struct({ reused: Schema.Boolean, id: Schema.NonEmptyString }),
});

const pinned = Effect.gen(function* () {
  const { root, write, configure } = yield* fixture;
  const state = yield* Testing.temporaryDirectory;
  const run = (...flags: string[]) => command(root, "packageFile", "--state", state, ...flags);
  yield* write("notes", "one");
  const first = yield* Run.json(run(), delivery);
  const check = run("--revision", first.revision);
  const pending = Run.json(
    ChildProcess.make(`${import.meta.dir}/../.build/current/engine`, ["pending", state], {
      stdin: "ignore",
      env: { PATH: "" },
      extendEnv: false,
    }),
    Schema.Array(Admission),
  );
  return { write, configure, run, first, check, pending };
});

Testing.effect("a revision rejects different bytes before admission and on a warm hit", () =>
  Effect.gen(function* () {
    const { write, run, first, check, pending } = yield* pinned;
    yield* write("notes", "two");
    expect((yield* Effect.flip(Run.text(check))).stdout).toContain(
      "EvaluationError: InvalidRequest",
    );
    expect(yield* pending).toEqual([]);
    const other = yield* Run.json(run(), delivery);
    expect(other.result.reused).toBe(false);
    expect(other.revision).not.toBe(first.revision);
    expect(yield* Run.exitCode(check)).not.toBe(0);
    yield* write("notes", "one");
    expect(yield* Run.json(check, delivery)).toEqual({
      ...first,
      result: { ...first.result, reused: true },
    });
  }),
);

Testing.effect("a pin does not reduce the checked request byte budget", () =>
  Effect.gen(function* () {
    const { root, write } = yield* fixture;
    const size = 65_240;
    yield* write("Isomer.ts", `${input} export const large = Files.text("${"x".repeat(size)}");`);
    const state = yield* Testing.temporaryDirectory;
    const run = (...args: string[]) => command(root, "large", "-s", state, ...args);
    const first = yield* Run.json(run(), delivery);
    expect((yield* Run.json(run("-r", first.revision), delivery)).result.reused).toBe(true);
  }),
);

Testing.effect("an equal proposal cannot satisfy a different declaration pin", () =>
  Effect.gen(function* () {
    const { write, configure, run, check, first } = yield* pinned;
    yield* write("src/Other.ts", source("notes"));
    yield* configure("./src/Other.ts");
    expect(yield* Run.exitCode(check)).not.toBe(0);
    const other = yield* Run.json(run(), delivery);
    expect(other.result.id).toBe(first.result.id);
    expect(other.revision).not.toBe(first.revision);
    expect(other.result.reused).toBe(true);
  }),
);

Testing.effect("pins apply across checkouts and cannot silently degrade to inspection", () =>
  Effect.gen(function* () {
    const { first, run } = yield* pinned;
    const { root, write } = yield* fixture;
    yield* write("notes", "one");
    const state = yield* Testing.temporaryDirectory;
    const check = (...flags: string[]) =>
      command(root, "packageFile", "-r", first.revision, ...flags);
    expect(yield* Run.json(check("-s", state), delivery)).toEqual(first);
    expect(yield* Run.exitCode(check())).not.toBe(0);
    expect(yield* Run.exitCode(check("-s", state, "-i"))).not.toBe(0);
    expect(yield* Run.exitCode(run("-r", `${first.revision}.extra`))).not.toBe(0);
  }),
);

// A second link to a helper leaves declaration bytes unchanged. The
// native source policy must reject it even though the requested data
// itself is private. This catches a CLI that drops the read set.
Testing.effect("the CLI hands imported observations to native admission", () =>
  Effect.gen(function* () {
    const { fs, root, read, write } = yield* fixture;
    const state = yield* Testing.temporaryDirectory;
    const run = command(root, "packageFile", "--state", state);
    yield* write("notes", "project input");
    yield* fs.link(`${root}/src/Input.ts`, `${root}/alias`);
    expect((yield* read).goal).toBe("File");
    expect(yield* Run.exitCode(run)).not.toBe(0);
    expect(yield* fs.exists(`${state}/sha256-${Bun.SHA256.hash("project input", "hex")}`)).toBe(
      false,
    );
    yield* fs.remove(`${root}/alias`);
    expect((yield* Run.json(run, delivery)).result.reused).toBe(false);
  }),
);

Testing.effect("the CLI refuses effects, cycles, untrusted providers and ambiguous records", () =>
  Effect.gen(function* () {
    const { fs, root, write } = yield* fixture;
    const marker = `${root}/should-not-exist`;
    const refuse = command(root, "selected");
    yield* write(
      "src/Input.ts",
      'import { entry as again } from "#Helper"; export const entry = again;',
    );
    for (const code of [
      `${input} export const selected = Files.text("ok"); Bun.write("${marker}", "bad");`,
      `${input} export const selected = Files.source(process.env.HOME);`,
      `${input} export const selected = Files.tree({ key: "a", key: "b" });`,
      'import { readFile } from "node:fs"; export const selected = readFile("notes");',
      'import { bootstrap } from "@universe/isomer/Bootstrap"; export const selected = bootstrap("build");',
      'export const selected = { target: "build" };',
      'export const selected = Object.constructor("return process")();',
      'import { entry } from "#Helper"; export const selected = entry;',
    ]) {
      yield* write("Isomer.ts", code);
      expect(yield* Run.exitCode(refuse)).not.toBe(0);
    }
    expect(yield* fs.exists(marker)).toBe(false);
  }),
);

Testing.effect("links and traversal cannot import declarations outside the project", () =>
  Effect.gen(function* () {
    const { fs, root, read, configure } = yield* fixture;
    const other = yield* fixture;
    yield* fs.remove(`${root}/src/Input.ts`);
    yield* fs.symlink(`${other.root}/src/Input.ts`, `${root}/src/Input.ts`);
    yield* Effect.flip(read);
    yield* configure("../Input.ts");
    yield* Effect.flip(read);
  }),
);

Testing.effect("a reused record cannot exceed the project-wide expansion budget", () =>
  Effect.gen(function* () {
    const { root, write } = yield* fixture;
    const size = 65;
    const keys = Array.from({ length: size }, (_unused, index) => `item${index}: file`);
    const copies = Array.from(
      { length: size },
      (_unused, index) => `const tree${index} = Files.tree(entries);`,
    );
    yield* write(
      "Isomer.ts",
      `${input} const file = Files.text("input"); const entries = {${keys.join(",")}}; ${copies.join("\n")} export const result = file;`,
    );
    const request = inspect(root, "result");
    yield* Effect.flip(request);
  }),
);

Testing.effect("generated maps select native names by literal key only", () =>
  Effect.gen(function* () {
    const { read, write } = yield* fixture;
    const code = `${input} const inputs = Object.freeze({"Example App": Files.text("name")});`;
    yield* write("src/Input.ts", `${code} export const entry = inputs["Example App"];`);
    expect((yield* read).goal).toBe("File");
    yield* write(
      "src/Input.ts",
      `${code} const key = "Example App"; export const entry = inputs[key];`,
    );
    yield* Effect.flip(read);
  }),
);

Testing.effect("changing the manifest invalidates its evidence even for an equal selection", () =>
  Effect.gen(function* () {
    const { read, write } = yield* fixture;
    const before = yield* read;
    yield* write("Isomer.ts", `${recipe}\n// same result`);
    expect((yield* read).digest).not.toBe(before.digest);
    yield* write("src/package.json", "{}");
    yield* Effect.flip(read);
  }),
);
