/**
 * Reproduce the stopped shadow trial's paired wall and CPU measurements.
 * Each process sees the same private target and verified installation.
 * Timing can only describe the frozen predictor, never authorize reuse.
 */
import * as Scorecard from "@universe/isomer/Scorecard";
import { Array, Config, Console, Effect, Option, Schema } from "effect";
import { compilation, project, settings } from "@universe/oxlint-effect/BuildFixture";
import { observeFiles, predictor } from "@universe/isomer/Observation";
import type { Checkpoint } from "@universe/isomer/Observation";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { currentHostPlatform } from "@universe/isomer/Platform";
import { expect } from "bun:test";
import type { fixture } from "@universe/oxlint-effect/BuildFixture";
import { product } from "#IsomerNative";

// Only the exact rejected sources may reproduce a wrong skip. Editing
// either turns the outside-input row into a required launch.
const frozen = {
  "packages/isomer/src/Observation.ts":
    "sha256:1cbe540019124e77d48e34e72928b50ddbc5bb24a53c35451974a40857c3254f",
  "apps/cli-universe/src/IsomerNative.ts":
    "sha256:4e4e303d164cbb1f5eb4a1a5960291ab90af44291aff37556d7b917c9cd14f3d",
};
export const identify = Effect.gen(function* () {
  const { files } = yield* observeFiles(`${import.meta.dir}/../../..`, Object.keys(frozen));
  yield* Console.log(JSON.stringify({ predictor, sources: files }));
  return Object.entries(frozen).every(([name, digest]) => files[name] === digest);
});

const pairs: Scorecard.SampleSize = 15;
const parity = 2;
const millisecondsPerSecond = 1000;
const time = Schema.decodeUnknownEffect(
  Schema.Struct({
    real: Schema.FiniteFromString,
    user: Schema.FiniteFromString,
    sys: Schema.FiniteFromString,
  }),
);
const reply = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      predictor: Schema.String,
      launch: Schema.Boolean,
      key: Schema.String,
      durationNS: Schema.Int,
      cpuUS: Schema.Int,
    }),
  ),
);
const cargoArgsFor = (target: string): readonly string[] => [
  "build",
  "--target",
  target,
  "--release",
  "--locked",
  "--message-format=json-render-diagnostics",
];

const prepare = Effect.fn(function* (
  { root, src, environment }: Effect.Success<typeof fixture>,
  { key, output, destination }: Checkpoint,
) {
  const spec = yield* currentHostPlatform;
  const selected = yield* Effect.forEach(settings, (name) =>
    Config.option(Config.String(name)).pipe(
      Effect.map((item) => (Option.isSome(item) ? [[name, item.value] as const] : [])),
    ),
  );
  return {
    root,
    src,
    environment,
    previous: { key, output, destination },
    selected: Object.fromEntries(selected.flat()),
    cargoArgs: cargoArgsFor(spec.rustTarget),
  };
});
type Sample = Effect.Success<ReturnType<typeof prepare>>;

const timed = Effect.fn(function* (sample: Sample, direct: boolean) {
  const { selected, cargoArgs, ...payload } = sample;
  const args = direct
    ? ["cargo", ...cargoArgs]
    : [process.execPath, "--no-install", `${import.meta.dir}/IsomerDecision.ts`];
  const env = direct ? {} : { SAMPLE: JSON.stringify(payload) };
  const result = yield* Run.collect(
    ChildProcess.make("/usr/bin/time", ["-p", ...args], {
      cwd: `${sample.root}/${project}`,
      env: { ...selected, ...sample.environment, ...env, LC_ALL: "C" },
      extendEnv: false,
      stdin: "ignore",
    }),
    { timeout: "15 minutes" },
  );
  expect(result.exitCode, result.stderr).toBe(0);
  const seconds = yield* time(
    /real\s+(?<real>[\d.]+)\s+user\s+(?<user>[\d.]+)\s+sys\s+(?<sys>[\d.]+)\s*$/u.exec(
      result.stderr,
    )?.groups,
  );
  return { seconds, stdout: result.stdout };
});

const run = Effect.fn(function* (sample: Sample, direct: boolean, prime?: "prime") {
  const { seconds, stdout } = yield* timed(sample, direct);
  if (!direct) {
    const decision = yield* reply(stdout);
    expect(decision).toMatchObject({ predictor, launch: false, key: sample.previous.key });
    return { seconds, ...decision };
  }
  const cargo = yield* compilation(
    `${sample.root}/${project}`,
    stdout,
    sample.environment.CARGO_TARGET_DIR,
  );
  if (prime === undefined) {
    expect(cargo).toEqual({ addonFresh: true, rebuilt: 0 });
  }
  return { seconds, ...cargo };
});

type Seconds = { readonly real: number; readonly user: number; readonly sys: number };
type Timed = { readonly seconds: Seconds };

const toMilliseconds = (seconds: number): number => Math.round(seconds * millisecondsPerSecond);
const cpuMilliseconds = (seconds: Seconds): number =>
  toMilliseconds(seconds.user) + toMilliseconds(seconds.sys);

const timingOf = (cargo: Timed, decision: Timed): Scorecard.PairTiming => ({
  baselineWallMs: toMilliseconds(cargo.seconds.real),
  candidateWallMs: toMilliseconds(decision.seconds.real),
  baselineCpuMs: cpuMilliseconds(cargo.seconds),
  candidateCpuMs: cpuMilliseconds(decision.seconds),
});

const cohort = Effect.fn(function* (sample: Sample, size: Scorecard.SampleSize) {
  return yield* Effect.forEach(Array.range(1, size), (pair) =>
    Effect.gen(function* () {
      const cargoFirst = pair % parity === 1;
      const first = yield* run(sample, cargoFirst);
      const second = yield* run(sample, !cargoFirst);
      const [cargo, decision] = cargoFirst ? [first, second] : [second, first];
      const timing = timingOf(cargo, decision);
      yield* Console.log(JSON.stringify({ predictor, pair, size, cargo, decision, timing }));
      return timing;
    }),
  );
});

const qualifyTiming = Effect.fn(function* (
  sample: Sample,
  previous: Checkpoint,
  timings: readonly Scorecard.PairTiming[],
) {
  const source = yield* product(sample.src);
  const destination = yield* product(previous.destination);
  expect(source.output).toBe(previous.output);
  expect(destination.output).toBe(previous.output);
  const verdict = yield* Effect.fromResult(
    Scorecard.qualify(timings, "unchanged", {
      requiredUnits: [project],
      selectedUnits: [project],
      cleanEquivalent: source.output === previous.output && destination.output === previous.output,
      uniqueComputations: 0,
      demandedOccurrences: 1,
      reusedNodes: 1,
      recomputedNodes: 0,
      restoredOutputs: 0,
      omittedInvocations: 0,
      coalescedWaits: 0,
      bytesRead: 0,
      bytesWritten: 0,
      bytesRetained: 0,
    }),
  );
  yield* Console.log(Scorecard.formatSummary(verdict));
  expect(verdict.scorecard.wrongSkip).toBe(false);
});

export const measure = Effect.fn(function* (
  trial: Effect.Success<typeof fixture>,
  previous: Checkpoint,
) {
  const sample = yield* prepare(trial, previous);
  yield* Console.log(
    JSON.stringify({
      predictor,
      cargoArgs: sample.cargoArgs,
      primeCargo: yield* run(sample, true, "prime"),
    }),
  );
  yield* Console.log(
    JSON.stringify({
      predictor,
      warmCargo: yield* run(sample, true),
      warmDecision: yield* run(sample, false),
    }),
  );
  const timings = yield* cohort(sample, pairs);
  yield* qualifyTiming(sample, previous, timings);
});
