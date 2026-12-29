/**
 * Exercise both the compiler header and the shared image from the same build.
 */
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path } from "effect";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { expect } from "bun:test";
import { generate } from "#Generate";

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.resolve(import.meta.dir, "..");
  const cwd = yield* Testing.temporaryDirectory;
  const run = (command: string, args: readonly string[]) =>
    Run.text(ChildProcess.make(command, args, { cwd, extendEnv: true, stdin: "ignore" }));
  for (const name of ["package.blood", "src", "Consumer.ts.fixture"]) {
    yield* fs.copy(path.join(root, "fixtures", name), path.join(cwd, name));
  }
  return { fs, path, root, cwd, run };
});

type Fixture = Effect.Success<typeof fixture>;

// A suspended reference can point at an eager schema with no type alias.
const declarations = JSON.stringify([
  {
    name: "Label",
    path: "trial.Label",
    fields: [{ name: "text", ty: "Str", depth: 0 }],
    variants: [],
  },
  {
    name: "Tree",
    path: "trial.Tree",
    fields: [],
    variants: [
      {
        name: "Leaf",
        fields: [
          { name: "label", ty: { Named: { path: "trial.Label", name: "Label" } }, depth: 0 },
        ],
      },
      {
        name: "Branch",
        fields: [
          { name: "children", ty: { Named: { path: "trial.Tree", name: "Tree" } }, depth: 1 },
        ],
      },
    ],
  },
]);

const build = Effect.fn(function* ({ cwd, path, run }: Fixture) {
  const header = path.join(cwd, "sample.h");
  const library = path.join(cwd, "sample #1%.dylib");
  const output = path.join(cwd, "Sample.ts");
  const options = { header, library, output };
  yield* run("blood", [
    "build",
    "sample",
    "--emit",
    "cdylib",
    "--emit-header",
    header,
    "-o",
    library,
  ]);
  const modules = [options, { declarations, output: path.join(cwd, "Tree.ts") }] as const;
  yield* generate({ modules, check: false });
  yield* generate({ modules, check: true });
  return options;
});

// Isolate the consumer from the checkout while using the locked dependency graph.
const dependencies = Effect.fn(function* ({ fs, cwd, root, path }: Fixture) {
  const workspace = path.resolve(root, "../..");
  const modules = path.join(cwd, "node_modules");
  yield* fs.makeDirectory(path.join(modules, "@universe"), { recursive: true });
  yield* fs.symlink(root, path.join(modules, "@universe/blood-effect"));
  yield* fs.symlink(path.join(root, "node_modules/effect"), path.join(modules, "effect"));
  yield* fs.symlink(path.join(workspace, "node_modules/@types"), path.join(modules, "@types"));
  yield* fs.writeFileString(
    path.join(cwd, "package.json"),
    JSON.stringify({ type: "module", imports: { "#Sample": "./Sample.ts" } }),
  );
  yield* fs.writeFileString(
    path.join(cwd, "tsconfig.json"),
    JSON.stringify({ extends: path.join(workspace, "tsconfig.json"), include: ["**/*.ts"] }),
  );
  yield* fs.rename(path.join(cwd, "Consumer.ts.fixture"), path.join(cwd, "Consumer.test.ts"));
});

Testing.effect("type-checks and runs the generated service against its Blood library", () =>
  Effect.gen(function* () {
    const trial = yield* fixture;
    yield* dependencies(trial);
    const options = yield* build(trial);
    yield* trial.run("tsrs", ["--noEmit", "--project", trial.cwd]);
    yield* trial.run("bun", ["test", "./Consumer.test.ts"]);
    const original = yield* trial.fs.readFileString(options.output);
    const stale = { ...options, library: `${options.library}.moved` };
    const error = yield* Effect.flip(generate({ modules: [stale], check: true }));
    expect(error.message).toContain("Stale Blood service");
    expect(yield* trial.fs.readFileString(options.output)).toBe(original);
  }),
);
