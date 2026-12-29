/**
 * Test precision against a predetermined demand matrix. Every transition
 * must also match direct generation from the original Clang translation.
 */
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path, Schema } from "effect";
import { direct, generate } from "@universe/blood-effect/Generate";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { evaluate } from "#Client";
import { expect } from "bun:test";
import { frameLimit } from "#Frame";
import { projections } from "#Projection";

const declaration = (name: string) =>
  JSON.stringify([
    { name, path: `trial.${name}`, fields: [{ name: "ok", ty: "Bool", depth: 0 }], variants: [] },
  ]);

const fixture = Effect.gen(function* () {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* Testing.temporaryDirectory;
  const build = path.resolve(import.meta.dir, "../.build");
  const program = path.join(build, "current/blood-effect");
  const emit = yield* projections(program, path.join(directory, "cache"));
  const service = {
    header: path.join(build, "current/isomer.h"),
    library: path.join(build, "current/isomer.dylib"),
    output: path.join(directory, "Native.ts"),
  };
  const schema = { declarations: declaration("Answer"), output: path.join(directory, "Schema.ts") };
  return { fs, directory, program, service, schema, emit };
});

const trial = Effect.fn(function* (
  { program, service, schema, emit }: Effect.Success<typeof fixture>,
  library: string,
  name: string,
) {
  const modules = [
    { ...service, library },
    { ...schema, declarations: declaration(name) },
  ] as const;
  const result = yield* generate({ modules, check: false, emit });
  yield* generate({ modules, check: true, emit: direct(program) });
  return result.map(({ reused, written }) => [reused, written]);
});

const miss = [false, true];
const hit = [true, false];
const restored = [true, true];

Testing.effect("emits only demanded changes and restores both previous projections", () =>
  Effect.gen(function* () {
    const work = yield* fixture;
    const { library } = work.service;
    const run = (file: string, name: string) => trial(work, file, name);
    expect(yield* run(library, "Answer")).toEqual([miss, miss]);
    expect(yield* run(library, "Answer")).toEqual([hit, hit]);
    expect(yield* run(library, "Other")).toEqual([hit, miss]);
    expect(yield* run(`${library}.moved`, "Other")).toEqual([miss, hit]);
    expect(yield* run(library, "Answer")).toEqual([restored, restored]);
  }),
);

Testing.effect(
  "a warm result still runs destination lint and byte checks before either write",
  () =>
    Effect.gen(function* () {
      const work = yield* fixture;
      const { fs, service, schema, directory, emit } = work;
      yield* trial(work, service.library, "Answer");
      const original = yield* fs.readFileString(service.output);
      yield* fs.writeFileString(service.output, `\uFEFF${original}`);
      const check = (output: string, compare: boolean) =>
        generate({ modules: [service, { ...schema, output }], emit, check: compare });
      expect((yield* Effect.flip(check(schema.output, true))).message).toContain("Stale Blood");
      expect((yield* Effect.flip(check(`${directory}/bad_filename.ts`, false))).message).toContain(
        "unicorn(filename-case)",
      );
      expect(yield* fs.readFile(service.output)).toEqual(
        new TextEncoder().encode(`\uFEFF${original}`),
      );
      expect(yield* check(schema.output, false)).toMatchObject([
        { reused: true, written: true },
        { reused: true, written: false },
      ]);
    }),
);

Testing.effect(
  "concurrent demands execute once and a rejected projection never becomes a hit",
  () =>
    Effect.gen(function* () {
      const { emit, schema } = yield* fixture;
      const request = (input: string) => emit([{ command: ["schema"], input }]);
      const replies = yield* Effect.all(
        [request(schema.declarations), request(schema.declarations)],
        { concurrency: 2 },
      );
      expect(replies.filter((item) => item[0]?.reused === true)).toHaveLength(1);
      expect(replies[0][0]?.source).toBe(replies[1][0]?.source);
      yield* Effect.flip(request("invalid"));
      yield* Effect.flip(request("invalid"));
      expect((yield* request(schema.declarations))[0]?.reused).toBe(true);
    }),
);

const measurement = Schema.Struct({
  kind: Schema.Literals(["service", "schema"]),
  reused: Schema.Boolean,
  written: Schema.Boolean,
});
const report = Schema.Struct({
  mode: Schema.Literals(["bootstrap", "incremental", "fresh"]),
  projections: Schema.Array(measurement),
  elapsedNs: Schema.Int,
});
const metrics = Schema.decodeUnknownEffect(Schema.fromJsonString(report));

const expectCoalesced = (results: readonly (typeof report.Type)[]): void => {
  expect(results.map((item) => item.mode)).toEqual(["incremental", "incremental"]);
  const misses = results.flatMap((item) => item.projections.filter((node) => !node.reused));
  expect(misses.map((node) => node.kind).toSorted()).toEqual(["schema", "service"]);
};

const isolated = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const build = (yield* Path.Path).resolve(import.meta.dir, "../.build");
  const cwd = yield* fs.makeTempDirectoryScoped({ directory: build });
  yield* fs.copy(import.meta.dir, `${cwd}/src`);
  yield* fs.copyFile(`${import.meta.dir}/../package.json`, `${cwd}/package.json`);
  yield* fs.makeDirectory(`${cwd}/.build`);
  yield* fs.symlink(`${build}/current`, `${cwd}/.build/current`);
  const run = (...args: string[]) =>
    Run.text(
      ChildProcess.make(process.execPath, ["src/Bin.ts", "schema", "--metrics", ...args], {
        cwd,
        extendEnv: true,
        stdin: "ignore",
      }),
    ).pipe(Effect.flatMap(metrics));
  return { fs, cwd, run };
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
    const pending = evaluate(goal);
    expect(checks).toBe(1);
    goal.fresh = false;
    expect((yield* pending).mode).toBe("fresh");
    expect(checks).toBe(1);
  }),
);

Testing.effect("bootstraps absent or invalid seeds and coalesces across CLI restarts", () =>
  Effect.gen(function* () {
    const { fs, cwd, run } = yield* isolated;
    const seed = `${cwd}/src/Native.ts`;
    yield* fs.remove(seed);
    yield* fs.remove(`${cwd}/src/Schema.ts`);
    expect((yield* run()).mode).toBe("bootstrap");
    const results = yield* Effect.all([run("--check"), run("--check")], { concurrency: 2 });
    expect((yield* run("--fresh", "--check")).mode).toBe("fresh");
    yield* fs.writeFileString(seed, "invalid seed");
    expect((yield* run()).mode).toBe("bootstrap");
    expectCoalesced(results);
  }),
);

Testing.effect("Clang location changes cut off before emission but a new export invalidates", () =>
  Effect.gen(function* () {
    const work = yield* fixture;
    const { directory, service, fs } = work;
    const header = `${directory}/relocated.h`;
    const source = yield* fs.readFileString(service.header);
    const moved = { ...work, service: { ...service, header } };
    yield* trial(work, service.library, "Answer");
    yield* fs.writeFileString(header, `\n${source}`);
    expect(yield* trial(moved, service.library, "Answer")).toEqual([hit, hit]);
    yield* fs.writeFileString(header, `${source}\nextern uint32_t another(void);\n`);
    expect(yield* trial(moved, service.library, "Answer")).toEqual([miss, hit]);
  }),
);

Testing.effect("a destination read error stops the batch before the first replacement", () =>
  Effect.gen(function* () {
    const { fs, service, schema, emit } = yield* fixture;
    yield* fs.makeDirectory(schema.output);
    yield* Effect.flip(generate({ modules: [service, schema], emit, check: false }));
    expect(yield* fs.exists(service.output)).toBe(false);
  }),
);

Testing.effect("rejects incomplete batches before publishing a single module", () =>
  Effect.gen(function* () {
    const { fs, service, schema } = yield* fixture;
    const error = yield* Effect.flip(
      generate({ modules: [service, schema], check: false, emit: () => Effect.succeed([]) }),
    );
    expect(error.message).toContain("emission count");
    expect(yield* fs.exists(service.output)).toBe(false);
    expect(yield* fs.exists(schema.output)).toBe(false);
  }),
);

Testing.effect("one overlong request falls back directly without losing its sibling hit", () =>
  Effect.gen(function* () {
    const { schema, emit, program } = yield* fixture;
    const small = { command: ["schema"], input: schema.declarations } as const;
    const large = { ...small, input: " ".repeat(yield* frameLimit) + small.input };
    const [reference] = yield* direct(program)([large]);
    yield* emit([small]);
    const results = yield* emit([large, small]);
    expect(results[0]).toEqual(reference);
    expect(results[1]?.source).toBe(reference?.source);
    expect(results[1]?.reused).toBe(true);
  }),
);

Testing.effect("an oversized native reply is never stored and still matches direct emission", () =>
  Effect.gen(function* () {
    const { emit, program } = yield* fixture;
    const fields = Array.from({ length: 100 }, (_item, index) => ({
      name: `items${index}`,
      ty: "Bool",
      depth: 50,
    }));
    const input = JSON.stringify([{ name: "Large", path: "trial.Large", fields, variants: [] }]);
    const requests = [{ command: ["schema"], input }] as const;
    const reference = yield* direct(program)(requests);
    const limit = yield* frameLimit;
    expect(input.length).toBeLessThan(limit);
    expect(reference[0]?.source.length).toBeGreaterThan(limit);
    expect(yield* emit(requests)).toEqual([...reference]);
    expect(yield* emit(requests)).toEqual([...reference]);
  }),
);
