/**
 * Check Build against isolated Cargo and Blood invocations. Compare the
 * products and both Effect modules byte for byte so the qualification task
 * can detect an incorrect cache hit or an unnecessary activation.
 */
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path, Schema } from "effect";
import { direct, generate } from "@universe/blood-effect/Generate";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { evaluate } from "#Client";
import { expect } from "bun:test";
import { origins } from "#Generation";

const reference = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const cwd = (yield* Path.Path).resolve(import.meta.dir, "../../..");
  const build = `${cwd}/packages/isomer/.build`;
  const active = `${build}/current`;
  const temp = yield* fs.makeTempDirectoryScoped({ directory: build });
  const env = {
    CARGO_BUILD_BUILD_DIR: `${temp}/intermediates`,
    MACOSX_DEPLOYMENT_TARGET: "15.0",
    SOURCE_DATE_EPOCH: "0",
  };
  const run = (command: string, args: readonly string[]) =>
    Run.text(ChildProcess.make(command, args, { cwd, env, extendEnv: true, stdin: "ignore" }));
  return { build, active, temp, run };
});

type Reference = Effect.Success<typeof reference>;

const dependencies = Effect.fn(function* ({ build, active, temp, run }: Reference) {
  const entry = `${temp}/declare.js`;
  yield* run("bun", [
    "build",
    "packages/isomer/src/Declare.ts",
    "--target=browser",
    "--format=iife",
    "--minify",
    "--outfile",
    entry,
  ]);
  yield* run("cmp", [entry, `${build}/declare.js`]);
  yield* run("cargo", [
    "build",
    "--locked",
    "--profile",
    "isomer",
    "-p",
    "isomer-turso",
    "-p",
    "blood-effect",
    "--target-dir",
    temp,
  ]);
  yield* run("cmp", [`${temp}/isomer/blood-effect`, `${active}/blood-effect`]);
  // Blood's manifest resolves the archive at its fixed workspace path.
  // Require the archive at that path to match the independent one first.
  yield* run("cmp", [`${temp}/isomer/libisomer_turso.a`, `${build}/isomer/libisomer_turso.a`]);
});

const products = Effect.fn(function* ({ active, temp, run }: Reference) {
  const compile = ["--db", `${temp}/compiler`, "build"];
  yield* run("blood", [
    ...compile,
    "isomer",
    "--emit",
    "cdylib",
    "--emit-header",
    `${temp}/isomer.h`,
    "-o",
    `${temp}/isomer.dylib`,
  ]);
  yield* run("blood", [...compile, "isomer.main", "-o", `${temp}/engine`]);
  for (const name of ["engine", "isomer.h", "isomer.dylib"]) {
    yield* run("cmp", [`${temp}/${name}`, `${active}/${name}`]);
  }
  const declarations = yield* run(`${temp}/engine`, ["schema"]);
  yield* generate({
    check: true,
    emit: direct(`${temp}/isomer/blood-effect`),
    modules: [
      {
        provenance: origins.service,
        header: `${temp}/isomer.h`,
        library: `${active}/isomer.dylib`,
        output: `${import.meta.dir}/Native.ts`,
      },
      { declarations, provenance: origins.schema, output: `${import.meta.dir}/Schema.ts` },
    ],
  });
});

const decode = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      activated: Schema.Boolean,
      bloodReused: Schema.Boolean,
      cargoShared: Schema.Boolean,
      emitterFresh: Schema.Boolean,
    }),
  ),
);

const request = (color: "always" | "never") =>
  Run.text(
    ChildProcess.make(
      process.execPath,
      [`${import.meta.dir}/Bin.ts`, "build", "--check", "--metrics"],
      {
        env: { CARGO_TERM_COLOR: color },
        extendEnv: true,
        stdin: "ignore",
      },
    ),
  ).pipe(Effect.flatMap(decode));

// Removing the emitter receipt forces a real rebuild. Both callers must
// observe its result, even when only the first caller invoked Cargo.
const concurrent = Effect.fn(function* (build: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.remove(`${build}/candidate/receipt`);
  yield* fs.remove(`${build}/blood-effect.receipt`);
  const pair = yield* Effect.all([request("never"), request("never")], { concurrency: 2 });
  expect(pair.filter((item) => item.cargoShared)).toHaveLength(1);
  expect(pair.some((item) => item.emitterFresh)).toBe(false);
  expect(pair.filter((item) => item.bloodReused)).toHaveLength(1);
  expect(pair.some((item) => item.activated)).toBe(false);
  const mixed = yield* Effect.all([request("never"), request("always")], { concurrency: 2 });
  expect(mixed.some((item) => item.cargoShared)).toBe(false);
});

const goal = { target: "build", fresh: false, check: true } as const;

const recoverInterrupted = Effect.fn(function* (build: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.writeFileString(`${build}/unconfirmed`, "abandoned");
  expect(yield* evaluate(goal)).toMatchObject({
    activated: false,
    bloodReused: false,
    cargoShared: false,
    emitterFresh: false,
    tursoFresh: false,
  });
  expect(yield* fs.exists(`${build}/unconfirmed`)).toBe(false);
});

const recoverRoots = Effect.fn(function* (build: string) {
  // Losing one root's proof must force only that crate. The unchanged
  // archive should stop propagation before either Blood build.
  const fs = yield* FileSystem.FileSystem;
  for (const root of ["blood-effect", "isomer-turso"]) {
    yield* fs.remove(`${build}/${root}.receipt`);
    expect(yield* evaluate(goal)).toMatchObject({
      activated: false,
      bloodReused: true,
      emitterFresh: root !== "blood-effect",
      tursoFresh: root !== "isomer-turso",
    });
  }
});

Testing.effect("a warm build matches independently rebuilt products without activation", () =>
  Effect.gen(function* () {
    expect(yield* evaluate({ ...goal, fresh: true })).toMatchObject({ bloodReused: false });
    const control = yield* reference;
    yield* concurrent(control.build);
    yield* recoverRoots(control.build);
    yield* recoverInterrupted(control.build);
    const result = yield* evaluate(goal);
    expect("excludedTests" in result ? result.excludedTests : 0).toBeGreaterThan(0);
    expect(result).toMatchObject({
      activated: false,
      bloodReused: true,
      cargoShared: false,
      emitterFresh: true,
      tursoFresh: true,
      mode: "incremental",
      projections: [
        { kind: "service", reused: true, written: false },
        { kind: "schema", reused: true, written: false },
      ],
    });
    yield* dependencies(control);
    yield* products(control);
  }).pipe(Effect.scoped),
);
