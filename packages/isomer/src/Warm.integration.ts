/**
 * Compare unchanged bindings or the whole self-build with direct execution.
 * BuildMeasurement times fresh processes. A valid sample needs the expected
 * generator and compiler decisions as well as correct generated files.
 */
import * as Scorecard from "#Scorecard";
import * as Testing from "effected/bun/testing";
import { Array, Config, Console, Effect, Result, Schema } from "effect";
import { checkWork, timed, untimed } from "#BuildMeasurement";
import { expect, test } from "bun:test";
import { ChildProcess } from "effect/process";

const target = Config.schema(Schema.Literals(["schema", "build"]), "ISOMER_WARM_TARGET").pipe(
  Config.withDefault("schema"),
);
const pairs = Config.schema(Schema.Literals(["15", "31"]), "ISOMER_WARM_PAIRS").pipe(
  Config.withDefault("15"),
);
const workspace = {
  command: (program: string, args: readonly string[]) =>
    ChildProcess.make(program, args, { env: { LC_ALL: "C" }, extendEnv: true, stdin: "ignore" }),
};

type Target = Config.Success<typeof target>;
const sample = Effect.fn(function* (goal: Target, fresh: boolean) {
  const result = yield* timed(workspace, fresh, goal);
  checkWork(result.metrics, fresh, goal === "schema" ? "schema" : "warm");
  return result;
});

// Round the decimal timer output before handing it to the scorecard. Scorecard
// normalizes to microseconds so a ratio at the limit does not round above it.
const millisecondsPerSecond = 1000;
const toMilliseconds = (seconds: number) => Math.round(seconds * millisecondsPerSecond);
const cost = ({ real, user, sys }: Effect.Success<ReturnType<typeof timed>>["seconds"]) => ({
  wall: toMilliseconds(real),
  cpu: toMilliseconds(user) + toMilliseconds(sys),
});
const period = 2;
const compare = Effect.fn(function* (goal: Target, pair: number) {
  const directFirst = pair % period === 1;
  const first = yield* sample(goal, directFirst);
  const second = yield* sample(goal, !directFirst);
  const [direct, incremental] = directFirst ? [first, second] : [second, first];
  yield* Console.log(JSON.stringify({ goal, pair, direct, incremental }));
  const baseline = cost(direct.seconds);
  const actual = cost(incremental.seconds);
  expect(baseline.wall).toBeGreaterThan(0);
  expect(baseline.cpu).toBeGreaterThan(0);
  return {
    baselineWallMs: baseline.wall,
    candidateWallMs: actual.wall,
    baselineCpuMs: baseline.cpu,
    candidateCpuMs: actual.cpu,
  };
});

type IntervalView = {
  readonly low: number;
  readonly median: number;
  readonly high: number;
  readonly met: boolean;
};
const viewInterval = (interval: Scorecard.OrderInterval): IntervalView => ({
  low: interval.lower,
  median: interval.median,
  high: interval.upper,
  met: interval.passed,
});
const evaluate = (trials: readonly Scorecard.PairTiming[]) =>
  Scorecard.evaluatePairs(trials, "unchanged");
const checkedEvaluation = (trials: readonly Scorecard.PairTiming[]) => {
  const result = evaluate(trials);
  expect(Result.isSuccess(result)).toBe(true);
  return Result.getOrThrow(result);
};

const shortPairs = 15;
const longPairs = 31;
const tieBaselineMs = 350;
const tieCandidateMs = 280;
const tieTrial = {
  baselineWallMs: tieBaselineMs,
  candidateWallMs: tieCandidateMs,
  baselineCpuMs: tieBaselineMs,
  candidateCpuMs: tieCandidateMs,
};
const slowTrial = {
  ...tieTrial,
  candidateWallMs: tieBaselineMs,
  candidateCpuMs: tieBaselineMs,
};
const expectTieBoundary = (size: Scorecard.SampleSize) => {
  const { upper } = Scorecard.orderStatisticIndices[size];
  const accepted = size - 1 - upper;
  const trials = (slowPairs: number) =>
    Array.range(1, size).map((pair) => (pair <= slowPairs ? slowTrial : tieTrial));
  const passed = checkedEvaluation(trials(accepted));
  expect(viewInterval(passed.wall)).toMatchObject({ high: passed.wall.limit, met: true });
  expect(viewInterval(passed.cpu)).toMatchObject({ high: passed.cpu.limit, met: true });
  const rejected = checkedEvaluation(trials(accepted + 1));
  expect(viewInterval(rejected.wall)).toMatchObject({ high: 1, met: false });
};
test("the upper rank accepts an exact budget tie and rejects one extra slow pair", () => {
  for (const size of [shortPairs, longPairs] as const) {
    expectTieBoundary(size);
  }
});

Testing.effect("warm requests report wall and CPU ratios against direct execution", () =>
  Effect.gen(function* () {
    const goal = yield* target;
    const size = yield* pairs;
    const count = Number(size);
    yield* untimed(workspace, true, goal);
    yield* untimed(workspace, false, goal);
    const trials = yield* Effect.forEach(Array.range(1, count), (pair) => compare(goal, pair));
    const evaluation = yield* Effect.fromResult(evaluate(trials));
    const wall = viewInterval(evaluation.wall);
    const cpu = viewInterval(evaluation.cpu);
    yield* Console.log(JSON.stringify({ goal, count, budget: evaluation.wall.limit, wall, cpu }));
  }),
);
