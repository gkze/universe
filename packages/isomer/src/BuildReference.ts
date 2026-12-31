/**
 * Build the independent controls used by the self-build and transition
 * tests. Both compare Blood outputs from empty compiler stores. Full
 * qualification also checks the Rust archive, emitter, and both projections.
 */
import { Console, Data, Effect, FileSystem, Path, Schema } from "effect";
import { direct, generate } from "@universe/blood-effect/Generate";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { cargoEnvironment } from "#Build";
import { origins } from "#Generation";

export const reference = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const cwd = (yield* Path.Path).resolve(import.meta.dir, "../../..");
  const build = `${cwd}/packages/isomer/.build`;
  const active = `${build}/current`;
  const temp = yield* fs.makeTempDirectoryScoped({ directory: build });
  const env = {
    ...(yield* cargoEnvironment()),
    CARGO_BUILD_BUILD_DIR: `${temp}/intermediates`,
  };
  const run = (command: string, args: readonly string[]) =>
    Run.text(ChildProcess.make(command, args, { cwd, env, extendEnv: true, stdin: "ignore" }));
  return { build, active, temp, run, cwd };
});

export type Reference = Effect.Success<typeof reference>;

export const dependencies = Effect.fn(function* ({ build, active, temp, run }: Reference) {
  const entry = `${temp}/declare.js`;
  const source = "packages/isomer/src/Declare.ts";
  yield* run("bun", [
    "build",
    source,
    "--target=browser",
    "--format=iife",
    "--minify",
    "--outfile",
    entry,
  ]);
  yield* run("cmp", [entry, `${build}/declare.js`]);
  const crates = ["-p", "isomer-turso", "-p", "blood-effect"];
  yield* run("cargo", [
    "build",
    "--locked",
    "--profile",
    "isomer",
    ...crates,
    "--target-dir",
    temp,
  ]);
  yield* run("cmp", [`${temp}/isomer/blood-effect`, `${active}/blood-effect`]);
  // Blood's manifest resolves the archive at its fixed workspace path.
  // Require the archive at that path to match the independent one first.
  yield* run("cmp", [`${temp}/isomer/libisomer_turso.a`, `${build}/isomer/libisomer_turso.a`]);
});

export const nativeProducts = ["engine", "isomer.h", "isomer.dylib"];
class InvalidReference extends Data.TaggedError("InvalidReference")<{ readonly message: string }> {}

// A new --db alone can still reuse code from a prior build on this host.
// Require evidence of actual compilation from both independent invocations.
const positiveCount = Schema.Int.check(Schema.isGreaterThan(0));
const profileSchema = Schema.Struct({
  profile: Schema.Literal(1),
  query: Schema.Struct({ fallback: Schema.Literal("cold_store") }),
  emit: Schema.Struct({
    compiled: positiveCount,
    artifact_hit: Schema.Literal(false),
    obj_local_hits: Schema.Literal(0),
    obj_backing_hits: Schema.Literal(0),
    obj_host_hits: Schema.Literal(0),
  }),
});
const coldProfile = Schema.decodeEffect(Schema.fromJsonString(profileSchema));

export const compileBlood = Effect.fn(function* (temp: string, cwd: string) {
  const groups = [
    [
      "isomer",
      "--emit",
      "cdylib",
      "--emit-header",
      `${temp}/isomer.h`,
      "-o",
      `${temp}/isomer.dylib`,
    ],
    ["isomer.main", "-o", `${temp}/engine`],
  ] as const;
  for (const args of groups) {
    const store = `${temp}/${args[0]}-reference`;
    const options = ["--self-profile-json", "--db", `${store}/compiler`, "build", ...args];
    const command = ChildProcess.make("blood", options, {
      cwd,
      stdin: "ignore",
      extendEnv: true,
      env: {
        BLOOD_CACHE_DIR: `${store}/cache`,
        BLOOD_DAEMON: "0",
        BLOOD_OBJ_CACHE: "0",
        MACOSX_DEPLOYMENT_TARGET: "15.0",
        SOURCE_DATE_EPOCH: "0",
      },
    });
    const { stderr, exitCode } = yield* Run.collect(command);
    if (exitCode !== 0) {
      yield* Effect.fail(new InvalidReference({ message: stderr }));
    }
    const profile = yield* coldProfile(stderr);
    yield* Console.log(JSON.stringify({ reference: args[0], profile }));
  }
});

export const products = Effect.fn(function* ({ active, temp, run, cwd }: Reference) {
  yield* compileBlood(temp, cwd);
  for (const name of nativeProducts) {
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
