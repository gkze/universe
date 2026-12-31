/**
 * Exercise the CLI against a private copy of the active generation. A valid
 * native seed permits repairing TypeScript modules. An unverified executable
 * must never authorize itself through either binding generation path.
 */
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path, Schema } from "effect";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { buildGoal } from "#Build";
import { expect } from "bun:test";

const measurement = Schema.Struct({
  kind: Schema.Literals(["service", "schema"]),
  reused: Schema.Boolean,
  written: Schema.Boolean,
});
const report = Schema.Struct({
  mode: Schema.Literals(["bootstrap", "incremental", "fresh"]),
  bindingLaunches: Schema.Struct({
    engine: Schema.Int,
    observe: Schema.Int,
    direct: Schema.Int,
    worker: Schema.Int,
  }),
  projections: Schema.Array(measurement),
  elapsedNs: Schema.Int,
});
const metrics = Schema.decodeUnknownEffect(Schema.fromJsonString(report));

const expectCoalesced = (results: readonly (typeof report.Type)[]): void => {
  expect(results.map((item) => item.mode)).toEqual(["incremental", "incremental"]);
  const misses = results.flatMap((item) => item.projections.filter((node) => !node.reused));
  expect(misses.map((node) => node.kind).toSorted()).toEqual(["schema", "service"]);
  for (const { bindingLaunches, projections: outputs } of results) {
    expect(bindingLaunches).toEqual({
      engine: 1,
      observe: 1,
      direct: 0,
      worker: outputs.filter((node) => !node.reused).length,
    });
  }
};

const privateCopy = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const build = (yield* Path.Path).resolve(import.meta.dir, "../.build");
  const cwd = yield* fs.makeTempDirectoryScoped({ directory: build });
  yield* fs.copy(import.meta.dir, `${cwd}/src`);
  const root = `${cwd}/.build`;
  yield* fs.makeDirectory(root);
  yield* Effect.forEach(["package.json", "Isomer.ts", ".build/binding-seed"], (file) =>
    fs.copyFile(`${import.meta.dir}/../${file}`, `${cwd}/${file}`),
  );
  yield* fs.copy(yield* fs.realPath(`${build}/current`), `${root}/a`);
  yield* fs.symlink("a", `${root}/current`);
  return { fs, cwd, root };
});

const isolated = Effect.gen(function* () {
  const { fs, cwd, root } = yield* privateCopy;
  const settings = { cwd, extendEnv: true, stdin: "ignore" } as const;
  const command = (...args: string[]) =>
    ChildProcess.make(process.execPath, ["src/Bin.ts", ...args], settings);
  const run = (...args: string[]) =>
    Run.text(command("bindings", "-m", ...args)).pipe(Effect.flatMap(metrics));
  const refused = Effect.fn(function* (...args: string[]) {
    const result = yield* Run.collect(command(...args));
    expect(result.exitCode).not.toBe(0);
    expect([result.stdout, result.stderr].join("\n")).toContain("Incomplete Isomer generation");
  });
  return { fs, cwd, root, run, refused };
});

Testing.effect("a deferred bindings check captures its write and freshness policy once", () =>
  Effect.gen(function* () {
    let checks = 0;
    const goal = {
      target: "bindings" as const,
      get check() {
        checks += 1;
        return true;
      },
      fresh: true,
    };
    const pending = buildGoal(goal);
    expect(checks).toBe(1);
    goal.fresh = false;
    expect((yield* pending).mode).toBe("fresh");
    expect(checks).toBe(1);
  }),
);

Testing.effect("bootstraps absent or invalid modules and coalesces across CLI restarts", () =>
  Effect.gen(function* () {
    const { fs, cwd, run } = yield* isolated;
    const seed = `${cwd}/src/Native.ts`;
    yield* fs.remove(seed);
    yield* fs.remove(`${cwd}/src/Schema.ts`);
    expect((yield* run()).mode).toBe("bootstrap");
    const results = yield* Effect.all([run("--check"), run("--check")], { concurrency: 2 });
    expect(yield* run("--fresh", "--check")).toMatchObject({
      mode: "fresh",
      bindingLaunches: { engine: 1, observe: 0, direct: 2, worker: 0 },
    });
    yield* fs.writeFileString(seed, "invalid seed");
    expect((yield* run()).mode).toBe("bootstrap");
    expectCoalesced(results);
  }),
);

Testing.effect("a substituted engine cannot run a project, coordinator or binding request", () =>
  Effect.gen(function* () {
    const { fs, root, refused, run } = yield* isolated;
    const engine = `${root}/a/engine`;
    yield* fs.rename(engine, `${root}/original`);
    yield* fs.copyFile(`${root}/a/blood-effect`, engine);
    yield* refused("project", "--tree", Bun.SHA256.hash("absent", "hex"), "--state", root);
    yield* refused("--stdin", "--state", root);
    yield* refused("bindings");
    yield* refused("bindings", "--fresh", "--check");
    yield* fs.rename(`${root}/original`, engine);
    expect((yield* run("--check")).mode).toBe("incremental");
  }),
);

Testing.effect("direct generation cannot grant authority to a swapped emitter", () =>
  Effect.gen(function* () {
    const { fs, root, refused, cwd } = yield* isolated;
    const emitter = `${root}/a/blood-effect`;
    yield* fs.remove(emitter);
    yield* fs.copyFile(`${root}/a/engine`, emitter);
    yield* refused("bindings", "--check");
    yield* fs.remove(`${cwd}/src/Schema.ts`);
    yield* refused("bindings");
  }),
);

Testing.effect("a linked emitter or missing native seed requires a new build", () =>
  Effect.gen(function* () {
    const { fs, root, refused } = yield* isolated;
    const emitter = `${root}/a/blood-effect`;
    const saved = `${root}/original`;
    yield* fs.rename(emitter, saved);
    yield* fs.symlink(saved, emitter);
    yield* refused("bindings", "--fresh");
    yield* fs.rename(saved, emitter);
    yield* fs.remove(`${root}/binding-seed`);
    yield* refused("bindings");
  }),
);

Testing.effect("read-only binding checks require regular modules with a matching receipt", () =>
  Effect.gen(function* () {
    const { fs, root, cwd, refused } = yield* isolated;
    const file = `${cwd}/src/Schema.ts`;
    yield* fs.rename(file, `${root}/copy`);
    yield* fs.symlink(`${root}/copy`, file);
    yield* refused("bindings", "--check");
    yield* refused("bindings", "--fresh", "--check");
  }),
);

const seedFields = Schema.decodeEffect(Schema.fromJsonString(Schema.JsonObject));
Testing.effect("only a writer can repair an incorrect module digest", () =>
  Effect.gen(function* () {
    const { fs, root, refused, run } = yield* isolated;
    const file = `${root}/binding-seed`;
    const stamp = yield* fs.readFileString(file);
    const fields = yield* seedFields(stamp);
    const changed = JSON.stringify({ ...fields, modules: Bun.SHA256.hash("stale", "hex") });
    yield* fs.writeFileString(file, changed);
    yield* refused("bindings", "--check");
    yield* refused("bindings", "--fresh", "--check");
    expect((yield* run()).mode).toBe("bootstrap");
    expect(yield* fs.readFileString(file)).toBe(stamp);
  }),
);
