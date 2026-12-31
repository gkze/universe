/**
 * Exercise paired order-statistic bounds, workload limits, reuse scorecard
 * ratios and the qualification gate. A timing win never overrides a missed
 * required unit or a result that differs from the clean reference.
 */
import * as Scorecard from "#Scorecard";
import { Option, Result } from "effect";
import { expect, test } from "bun:test";

type ScorecardMetrics = Omit<Scorecard.ScorecardInput, "workload">;
type Ratios = readonly number[];
const baseMs = 512;
const pair = (wallRatio: number, cpuRatio = wallRatio): Scorecard.PairTiming => ({
  baselineWallMs: baseMs,
  candidateWallMs: wallRatio * baseMs,
  baselineCpuMs: baseMs,
  candidateCpuMs: cpuRatio * baseMs,
});
const sequence = (count: number, step: number): Ratios =>
  Array.from({ length: count }, (_element, index) => 0.5 + index * step);
const pairsFor = (wall: Ratios, cpu: Ratios = wall): readonly Scorecard.PairTiming[] =>
  wall.map((ratio, index) => pair(ratio, cpu[index] ?? ratio));
const success = <Value>(result: Result.Result<Value, Scorecard.ScorecardError>): Value => {
  expect(Result.isSuccess(result)).toBe(true);
  return Result.getOrThrow(result);
};
const expectFailure = (
  result: Result.Result<unknown, Scorecard.ScorecardError>,
  reason: Scorecard.ScorecardErrorReason,
): void => {
  expect(Result.isFailure(result)).toBe(true);
  const error = Option.getOrThrow(Result.getFailure(result));
  expect(error).toBeInstanceOf(Scorecard.ScorecardError);
  expect(error._tag).toBe("ScorecardError");
  expect(error.reason).toBe(reason);
};
const expectInterval = (
  interval: Scorecard.OrderInterval,
  [lower, median, upper, passed]: readonly [number, number, number, boolean],
): void => {
  expect(interval.lower).toBeCloseTo(lower, 10);
  expect(interval.median).toBeCloseTo(median, 10);
  expect(interval.upper).toBeCloseTo(upper, 10);
  expect(interval.passed).toBe(passed);
};
const metrics = (overrides: Partial<ScorecardMetrics> = {}): ScorecardMetrics => ({
  requiredUnits: ["schema"],
  selectedUnits: ["schema"],
  cleanEquivalent: true,
  uniqueComputations: 1,
  demandedOccurrences: 1,
  reusedNodes: 1,
  recomputedNodes: 0,
  restoredOutputs: 0,
  omittedInvocations: 0,
  coalescedWaits: 0,
  bytesRead: 0,
  bytesWritten: 0,
  bytesRetained: 0,
  ...overrides,
});
test("pairedInterval uses exact 15- and 31-pair order statistics", () => {
  const passing = success(Scorecard.pairedInterval(sequence(15, 1 / 64).toReversed(), 0.8));
  expect(passing.count).toBe(15);
  expectInterval(passing, [0.546875, 0.609375, 0.671875, true]);
  const straddling = success(Scorecard.pairedInterval(sequence(15, 1 / 32), 0.8));
  expectInterval(straddling, [0.59375, 0.71875, 0.84375, false]);
  const boundaryRatios = [...sequence(11, 1 / 64), 0.8, 0.9, 0.9, 0.9];
  const boundary = success(Scorecard.pairedInterval(boundaryRatios, 0.8));
  expect([boundary.upper, boundary.passed]).toEqual([0.8, true]);
  const long = success(Scorecard.pairedInterval(sequence(31, 1 / 32), 1.1));
  expect(long.count).toBe(31);
  expectInterval(long, [0.78125, 0.96875, 1.15625, false]);
  const reduced = sequence(31, 1 / 64);
  const passLong = success(Scorecard.pairedInterval(reduced, 1.1));
  expectInterval(passLong, [0.640625, 0.734375, 0.828125, true]);
  expect(success(Scorecard.pairedInterval(reduced, 0.8)).passed).toBe(false);
});
test("pairedInterval rejects invalid cohorts, ratios and limits with ScorecardError", () => {
  for (const count of [0, 14, 16, 30, 32]) {
    expectFailure(Scorecard.pairedInterval(sequence(count, 1 / 64), 0.8), "InvalidSampleCount");
  }
  const invalidRatios = [0, -0.25, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (const invalid of invalidRatios) {
    const ratios = [...sequence(14, 1 / 64), invalid];
    expectFailure(Scorecard.pairedInterval(ratios, 0.8), "InvalidRatio");
  }
  const ratios = sequence(15, 1 / 64);
  for (const limit of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    expectFailure(Scorecard.pairedInterval(ratios, limit), "InvalidLimit");
  }
});
test("evaluatePairs applies workload limits and computes wall and CPU independently", () => {
  const pairs = pairsFor(sequence(15, 1 / 32));
  for (const workload of ["unchanged", "unrelated"] as const) {
    const { wall, cpu } = success(Scorecard.evaluatePairs(pairs, workload));
    expect([wall.limit, wall.passed, cpu.passed]).toEqual([0.8, false, false]);
  }
  for (const workload of ["edit", "revert"] as const) {
    const { wall, cpu } = success(Scorecard.evaluatePairs(pairs, workload));
    expect([wall.limit, wall.passed, cpu.passed]).toEqual([1.1, true, true]);
  }
  const slow = pairsFor(sequence(31, 1 / 32));
  for (const workload of ["edit", "revert"] as const) {
    const { wall } = success(Scorecard.evaluatePairs(slow, workload));
    expect([wall.limit, wall.passed]).toEqual([1.1, false]);
  }
  const mixed = pairsFor(sequence(15, 1 / 64), sequence(15, 1 / 32));
  const { wall, cpu } = success(Scorecard.evaluatePairs(mixed, "unchanged"));
  expect([wall.passed, wall.upper]).toEqual([true, 0.671875]);
  expect(cpu.passed).toBe(false);
  expect(cpu.upper).toBeCloseTo(0.84375, 10);
});
test("evaluatePairs accepts exact decimal ratio ties at the 0.80 and 1.10 limits", () => {
  for (const [baselineMs, candidateMs, workload, limit] of [
    [0.35, 0.28, "unchanged", 0.8],
    [0.7, 0.56, "unchanged", 0.8],
    [350, 280, "unchanged", 0.8],
    [700, 560, "unchanged", 0.8],
    [0.7, 0.77, "edit", 1.1],
  ] as const) {
    const pairs = Array.from({ length: 15 }, () => ({
      baselineWallMs: baselineMs,
      candidateWallMs: candidateMs,
      baselineCpuMs: baselineMs,
      candidateCpuMs: candidateMs,
    }));
    const { wall, cpu } = success(Scorecard.evaluatePairs(pairs, workload));
    expect(wall.upper).toBeCloseTo(limit, 10);
    expect([wall.passed, cpu.passed]).toEqual([true, true]);
  }
  const ratios = Array.from({ length: 15 }, () => 0.28 / 0.35);
  expect(success(Scorecard.pairedInterval(ratios, 0.8)).passed).toBe(true);
});
test("evaluatePairs rejects invalid pair timings, cohort sizes and workloads", () => {
  const invalidPairs = [
    { ...pair(0.5), baselineWallMs: 0 },
    { ...pair(0.5), baselineWallMs: -baseMs },
    { ...pair(0.5), candidateWallMs: Number.NaN },
    { ...pair(0.5), baselineCpuMs: Number.POSITIVE_INFINITY },
    { ...pair(0.5), candidateCpuMs: 0 },
  ];
  for (const invalid of invalidPairs) {
    const pairs = Array.from({ length: 15 }, () => invalid);
    expectFailure(Scorecard.evaluatePairs(pairs, "unchanged"), "InvalidPair");
  }
  const short = pairsFor(sequence(14, 1 / 64));
  expectFailure(Scorecard.evaluatePairs(short, "unchanged"), "InvalidSampleCount");
  const valid = pairsFor(sequence(15, 1 / 64));
  // @ts-expect-error Exercise an unknown workload from an untyped caller.
  expectFailure(Scorecard.evaluatePairs(valid, "typo"), "InvalidWorkload");
});
test("computeScorecard scores the protocol edit example and preserves counters", () => {
  const scorecard = success(
    Scorecard.computeScorecard({
      ...metrics({
        requiredUnits: ["schema"],
        selectedUnits: ["service", "schema"],
        uniqueComputations: 7,
        demandedOccurrences: 9,
        bytesRead: 1024,
        bytesRetained: 2048,
      }),
      workload: "edit",
    }),
  );
  expect(scorecard.requiredUnits).toEqual(["schema"]);
  expect(scorecard.selectedUnits).toEqual(["schema", "service"]);
  expect([scorecard.missedUnits, scorecard.excessUnits]).toEqual([0, 1]);
  expect([scorecard.recall, scorecard.precision, scorecard.amplification]).toEqual([1, 0.5, 2]);
  expect([scorecard.wrongSkip, scorecard.bytesRetained]).toEqual([false, 2048]);
  expect(scorecard.uniqueComputations).toBe(7);
  expect(scorecard.demandedOccurrences).toBe(9);
});
test("computeScorecard marks misses and clean-reference mismatches as wrong skips", () => {
  const missedInput: Scorecard.ScorecardInput = {
    ...metrics({ requiredUnits: ["schema"], selectedUnits: ["service"] }),
    workload: "unchanged",
  };
  const missed = success(Scorecard.computeScorecard(missedInput));
  expect([missed.missedUnits, missed.recall, missed.precision]).toEqual([1, 0, 0]);
  expect([missed.amplification, missed.wrongSkip]).toEqual([1, true]);
  const mismatchInput: Scorecard.ScorecardInput = {
    ...metrics({ cleanEquivalent: false }),
    workload: "revert",
  };
  const mismatch = success(Scorecard.computeScorecard(mismatchInput));
  expect([mismatch.missedUnits, mismatch.cleanEquivalent]).toEqual([0, false]);
  expect(mismatch.wrongSkip).toBe(true);
});
test("computeScorecard treats units as sets, handles empty R and rejects bad input", () => {
  const setInput: Scorecard.ScorecardInput = {
    ...metrics({ requiredUnits: ["b", "a", "a"], selectedUnits: ["c", "a"] }),
    workload: "unrelated",
  };
  const scored = success(Scorecard.computeScorecard(setInput));
  expect(scored.requiredUnits).toEqual(["a", "b"]);
  expect(scored.selectedUnits).toEqual(["a", "c"]);
  expect([scored.missedUnits, scored.excessUnits, scored.recall]).toEqual([1, 1, 0.5]);
  expect([scored.precision, scored.amplification]).toEqual([0.5, 1]);
  const emptyInput: Scorecard.ScorecardInput = {
    ...metrics({ requiredUnits: [], selectedUnits: [] }),
    workload: "unrelated",
  };
  const empty = success(Scorecard.computeScorecard(emptyInput));
  expect([empty.missedUnits, empty.excessUnits, empty.recall]).toEqual([0, 0, 1]);
  expect([empty.precision, empty.amplification, empty.wrongSkip]).toEqual([1, 0, false]);
  const badInput: Scorecard.ScorecardInput = {
    ...metrics({ bytesRead: -1 }),
    workload: "unchanged",
  };
  expectFailure(Scorecard.computeScorecard(badInput), "InvalidScorecard");
});
test("qualify passes and rejects excess selections for an empty required set", () => {
  const pairs = pairsFor(sequence(15, 1 / 64));
  const verdict = success(Scorecard.qualify(pairs, "unchanged", metrics()));
  expect([verdict.wall.passed, verdict.cpu.passed, verdict.passed]).toEqual([true, true, true]);
  expect(verdict.scorecard.wrongSkip).toBe(false);
  expect(verdict.reasons).toEqual([]);
  const cleanInput = metrics({ requiredUnits: [], selectedUnits: [] });
  const clean = success(Scorecard.qualify(pairs, "unchanged", cleanInput));
  expect([clean.scorecard.recall, clean.scorecard.precision]).toEqual([1, 1]);
  expect([clean.passed, clean.reasons]).toEqual([true, []]);
  const excessInput = metrics({ requiredUnits: [], selectedUnits: ["extra"] });
  const excess = success(Scorecard.qualify(pairs, "unchanged", excessInput));
  expect([excess.scorecard.missedUnits, excess.scorecard.excessUnits]).toEqual([0, 1]);
  expect([excess.scorecard.recall, excess.scorecard.precision]).toEqual([1, 0]);
  expect([excess.passed, excess.reasons]).toEqual([
    false,
    ["Empty required set had excess selections"],
  ]);
});
test("qualify fails wrong skips even when timing beats 0.80", () => {
  const fast = pairsFor(sequence(15, 0));
  const missedInput = metrics({ requiredUnits: ["schema"], selectedUnits: ["service"] });
  const missed = success(Scorecard.qualify(fast, "unchanged", missedInput));
  expect([missed.wall.passed, missed.cpu.passed]).toEqual([true, true]);
  expect([missed.scorecard.missedUnits, missed.scorecard.wrongSkip]).toEqual([1, true]);
  expect(missed.passed).toBe(false);
  expect(missed.reasons).toEqual(["correctness: missed 1 required unit(s)"]);
  const mismatchInput = metrics({ cleanEquivalent: false });
  const mismatch = success(Scorecard.qualify(fast, "unchanged", mismatchInput));
  expect(mismatch.wall.passed).toBe(true);
  expect(mismatch.scorecard.wrongSkip).toBe(true);
  expect(mismatch.passed).toBe(false);
  expect(mismatch.reasons).toEqual(["correctness: result differs from the clean reference"]);
});
test("qualify reports bound failures and applies workload limits", () => {
  const wallSlow = pairsFor(sequence(15, 1 / 32), sequence(15, 1 / 64));
  const wallFailure = success(Scorecard.qualify(wallSlow, "unchanged", metrics()));
  expect(wallFailure.wall.passed).toBe(false);
  expect(wallFailure.cpu.passed).toBe(true);
  expect(wallFailure.passed).toBe(false);
  expect(wallFailure.reasons).toEqual(["wall: upper bound 0.84× exceeds 0.80× limit"]);
  const cpuSlow = pairsFor(sequence(15, 1 / 64), sequence(15, 1 / 32));
  const cpuFailure = success(Scorecard.qualify(cpuSlow, "unchanged", metrics()));
  expect(cpuFailure.wall.passed).toBe(true);
  expect(cpuFailure.cpu.passed).toBe(false);
  expect(cpuFailure.reasons).toEqual(["cpu: upper bound 0.84× exceeds 0.80× limit"]);
  const bothSlow = pairsFor(sequence(15, 1 / 32));
  const unchanged = success(Scorecard.qualify(bothSlow, "unchanged", metrics()));
  expect(unchanged.wall.limit).toBe(0.8);
  expect(unchanged.passed).toBe(false);
  expect(unchanged.reasons).toHaveLength(2);
  for (const workload of ["edit", "revert"] as const) {
    const edit = success(Scorecard.qualify(bothSlow, workload, metrics()));
    expect(edit.wall.limit).toBe(1.1);
    expect(edit.passed).toBe(true);
    expect(edit.reasons).toEqual([]);
  }
  const straddling = pairsFor(sequence(31, 1 / 32));
  const unrelated = success(Scorecard.qualify(straddling, "unrelated", metrics()));
  expect(unrelated.wall.count).toBe(31);
  expect(unrelated.wall.upper).toBeCloseTo(1.15625, 10);
  expect(unrelated.passed).toBe(false);
  expect(unrelated.reasons).toHaveLength(2);
});
test("formatSummary renders concise passing and failing lines", () => {
  const pairs = pairsFor(sequence(15, 1 / 64));
  const passing = success(Scorecard.qualify(pairs, "unchanged", metrics()));
  const expected =
    "unchanged: wall 0.61× [0.55, 0.67] ≤ 0.80×, cpu 0.61× [0.55, 0.67] ≤ 0.80×, R=1 S=1, missed=0 excess=0, recall=100.0% precision=100.0% amplification=1.00× - PASS";
  expect(Scorecard.formatSummary(passing)).toBe(expected);
  const fast = pairsFor(sequence(15, 0));
  const missedInput = metrics({ requiredUnits: ["schema"], selectedUnits: ["service"] });
  const failing = success(Scorecard.qualify(fast, "unchanged", missedInput));
  const line = Scorecard.formatSummary(failing);
  expect(line).toContain("missed=1 excess=1");
  expect(line).toContain("recall=0.0% precision=0.0%");
  expect(line).toContain(" - FAIL (correctness: missed 1 required unit(s))");
});
