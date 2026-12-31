/**
 * Measure whole CLI processes for overlap, warm, and transition comparisons.
 * Keep process CPU and wall time separate from the CLI's internal timers.
 */
import { Effect, Schema } from "effect";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { expect } from "bun:test";

type Workspace = {
  readonly command: (program: string, args: readonly string[]) => ChildProcess.Command;
};
type Target = "build" | "schema";
export const services = ["DeclarationHost", "WasmHost", "MVCC"] as const;
const projections = ["service", "schema"];

// A warm baseline still invokes Cargo but must not recompile either crate.
// Check each Blood invocation separately. A single miss clears the joint flag.
export const checkWork = (
  metrics: Readonly<Record<string, Schema.Json>>,
  fresh: boolean,
  state: "schema" | "warm" | "edit" | "restored" | "rebuildEngine",
): void => {
  expect(metrics).toMatchObject({
    mode: fresh ? "fresh" : "incremental",
    bindingLaunches: {
      engine: 1,
      clang: 1,
      observe: Number(!fresh),
      direct: fresh ? projections.length : 0,
      worker: 0,
      other: 0,
    },
    projections: projections.map((kind) => ({ kind, reused: !fresh, written: false })),
  });
  if (state !== "schema") {
    const reused = state === "restored" || (state === "warm" && !fresh);
    const libraryReused = reused || state === "rebuildEngine";
    expect(metrics).toMatchObject({
      activated: state !== "warm",
      cargoShared: false,
      cargoRebuilt: 0,
      nativeLaunches: {
        bootstrap: 1,
        bundle: 1,
        cargoBuild: 1,
        cargoClean: 0,
        bloodBuild: Number(!libraryReused) + Number(!reused),
        bloodFetch: Number(libraryReused || reused),
        imports: fresh ? services.length : 0,
      },
      emitterFresh: true,
      tursoFresh: true,
      libraryReused,
      engineReused: reused,
      bloodReused: reused,
      bloodRestored: state === "restored" || state === "rebuildEngine",
      importsReused: fresh ? [] : services,
    });
  }
};

const report = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)),
);
const timing = Schema.decodeUnknownEffect(
  Schema.Struct({
    real: Schema.FiniteFromString,
    user: Schema.FiniteFromString,
    sys: Schema.FiniteFromString,
  }),
);
const seconds = /real\s+(?<real>[\d.]+)\s+user\s+(?<user>[\d.]+)\s+sys\s+(?<sys>[\d.]+)\s*$/u;
const args = (fresh: boolean, target: Target) => [
  "packages/isomer/src/Bin.ts",
  target === "schema" ? "bindings" : target,
  "--project",
  "packages/isomer",
  "--check",
  "--metrics",
  ...(fresh ? ["--fresh"] : []),
];
export const untimed = Effect.fn(function* (
  { command }: Workspace,
  fresh: boolean,
  target: Target = "build",
) {
  return yield* Run.text(command(process.execPath, args(fresh, target))).pipe(
    Effect.flatMap(report),
  );
});

// Vary a Cargo environment input without changing the products. The second
// caller may share a completion only with an equivalent command.
const overlap = Schema.Struct({
  activated: Schema.Boolean,
  libraryReused: Schema.Boolean,
  engineReused: Schema.Boolean,
  cargoShared: Schema.Boolean,
  cargoRebuilt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  nativeLaunches: Schema.Struct({ cargoBuild: Schema.Int, cargoClean: Schema.Int }),
  emitterFresh: Schema.Boolean,
});
export const overlapping = Effect.fn(function* (color: "always" | "never") {
  const command: Workspace["command"] = (program, options) =>
    ChildProcess.make(program, options, {
      cwd: `${import.meta.dir}/../../..`,
      env: { CARGO_TERM_COLOR: color },
      extendEnv: true,
      stdin: "ignore",
    });
  return yield* Schema.decodeUnknownEffect(overlap)(yield* untimed({ command }, false));
});

export const timed = Effect.fn(function* (
  { command }: Workspace,
  fresh: boolean,
  target: Target = "build",
) {
  const result = yield* Run.collect(
    command("/usr/bin/time", ["-p", process.execPath, ...args(fresh, target)]),
  );
  expect(result.exitCode, result.stderr).toBe(0);
  const time = yield* timing(seconds.exec(result.stderr)?.groups);
  return { seconds: time, metrics: yield* report(result.stdout) };
});
