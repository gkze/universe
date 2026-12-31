/**
 * Compare paired benchmark timings against order-statistic bounds and score
 * reuse from required and selected unit sets. Correctness gates every run:
 * omitted required units or a mismatch with the clean reference disqualify a
 * run regardless of its timings.
 */
import { Data, Result, Schema } from "effect";

const shortSampleSize = 15;
const longSampleSize = 31;
const ratioDigits = 2;
const percentDigits = 1;
const percentScale = 100;
const sortBefore = -1;
const sortAfter = 1;
const unchangedUpperLimit = 0.8;
const editUpperLimit = 1.1;
const microsecondsPerMillisecond = 1000;
const ratioTolerance = 1e-12;
export const orderStatisticIndices = {
  [shortSampleSize]: { lower: 3, median: 7, upper: 11 },
  [longSampleSize]: { lower: 9, median: 15, upper: 21 },
} as const;
export type ScorecardErrorReason =
  | "InvalidSampleCount"
  | "InvalidRatio"
  | "InvalidLimit"
  | "InvalidPair"
  | "InvalidWorkload"
  | "InvalidScorecard";
export class ScorecardError extends Data.TaggedError("ScorecardError")<{
  readonly reason: ScorecardErrorReason;
  readonly message: string;
}> {}
const positiveFinite = Schema.Finite.check(Schema.isGreaterThan(0), Schema.isFinite());
const nonNegativeFinite = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0), Schema.isFinite());
const nonNegativeInt = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
);
const unitRatio = Schema.Finite.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(1),
);
export const SampleSize = Schema.Literals([shortSampleSize, longSampleSize]);
export type SampleSize = typeof SampleSize.Type;
const workloadClasses = ["unchanged", "unrelated", "edit", "revert"] as const;
export const WorkloadClass = Schema.Literals(workloadClasses);
export type WorkloadClass = typeof WorkloadClass.Type;
const workloadLimits: Readonly<Record<WorkloadClass, number>> = {
  unchanged: unchangedUpperLimit,
  unrelated: unchangedUpperLimit,
  edit: editUpperLimit,
  revert: editUpperLimit,
};
export const PairTiming = Schema.Struct({
  baselineWallMs: positiveFinite,
  candidateWallMs: positiveFinite,
  baselineCpuMs: positiveFinite,
  candidateCpuMs: positiveFinite,
});
export type PairTiming = typeof PairTiming.Type;
export const OrderInterval = Schema.Struct({
  count: SampleSize,
  lower: positiveFinite,
  median: positiveFinite,
  upper: positiveFinite,
  passed: Schema.Boolean,
  limit: positiveFinite,
});
export type OrderInterval = typeof OrderInterval.Type;
export const ScorecardInput = Schema.Struct({
  workload: WorkloadClass,
  requiredUnits: Schema.Array(Schema.String),
  selectedUnits: Schema.Array(Schema.String),
  cleanEquivalent: Schema.Boolean,
  uniqueComputations: nonNegativeInt,
  demandedOccurrences: nonNegativeInt,
  reusedNodes: nonNegativeInt,
  recomputedNodes: nonNegativeInt,
  restoredOutputs: nonNegativeInt,
  omittedInvocations: nonNegativeInt,
  coalescedWaits: nonNegativeInt,
  bytesRead: nonNegativeInt,
  bytesWritten: nonNegativeInt,
  bytesRetained: nonNegativeInt,
});
export type ScorecardInput = typeof ScorecardInput.Type;
export const ReuseScorecard = Schema.Struct({
  workload: WorkloadClass,
  requiredUnits: Schema.Array(Schema.String),
  selectedUnits: Schema.Array(Schema.String),
  missedUnits: nonNegativeInt,
  excessUnits: nonNegativeInt,
  recall: unitRatio,
  precision: unitRatio,
  amplification: nonNegativeFinite,
  uniqueComputations: nonNegativeInt,
  demandedOccurrences: nonNegativeInt,
  reusedNodes: nonNegativeInt,
  recomputedNodes: nonNegativeInt,
  restoredOutputs: nonNegativeInt,
  omittedInvocations: nonNegativeInt,
  coalescedWaits: nonNegativeInt,
  bytesRead: nonNegativeInt,
  bytesWritten: nonNegativeInt,
  bytesRetained: nonNegativeInt,
  wrongSkip: Schema.Boolean,
  cleanEquivalent: Schema.Boolean,
});
export type ReuseScorecard = typeof ReuseScorecard.Type;
export const QualificationVerdict = Schema.Struct({
  wall: OrderInterval,
  cpu: OrderInterval,
  scorecard: ReuseScorecard,
  passed: Schema.Boolean,
  reasons: Schema.Array(Schema.String),
});
export type QualificationVerdict = typeof QualificationVerdict.Type;
type Cohort = { readonly count: SampleSize; readonly sorted: readonly number[] };
type Statistics = { readonly lower: number; readonly median: number; readonly upper: number };
type WorkloadLimit = { readonly workload: WorkloadClass; readonly limit: number };
const fail = (
  reason: ScorecardErrorReason,
  message: string,
): Result.Result<never, ScorecardError> => Result.fail(new ScorecardError({ reason, message }));
const mapSchemaResult = <Value>(
  decoded: Result.Result<Value, { readonly message: string }>,
  reason: ScorecardErrorReason,
): Result.Result<Value, ScorecardError> =>
  Result.isFailure(decoded)
    ? fail(reason, decoded.failure.message)
    : Result.succeed(decoded.success);
const sampleCountFailure = (count: number): Result.Result<never, ScorecardError> =>
  fail(
    "InvalidSampleCount",
    `Paired ratio count must be ${shortSampleSize} or ${longSampleSize}, received ${count}`,
  );
const isSampleSize = (count: number): count is SampleSize =>
  count === shortSampleSize || count === longSampleSize;
const decodeRatios = Schema.decodeUnknownResult(Schema.Array(positiveFinite));
const decodeLimit = Schema.decodeUnknownResult(positiveFinite);
const decodePairs = Schema.decodeUnknownResult(Schema.Array(PairTiming));
const decodeWorkload = Schema.decodeUnknownResult(WorkloadClass);
const decodeScorecardInput = Schema.decodeUnknownResult(ScorecardInput);
const decodeCohort = (ratios: readonly number[]): Result.Result<Cohort, ScorecardError> => {
  const count = ratios.length;
  if (!isSampleSize(count)) {
    return sampleCountFailure(count);
  }
  const decoded = mapSchemaResult(decodeRatios(ratios), "InvalidRatio");
  if (Result.isFailure(decoded)) {
    return Result.fail(decoded.failure);
  }
  return Result.succeed({
    count,
    sorted: decoded.success.toSorted((left, right) => left - right),
  });
};
const orderStatistics = (
  sorted: readonly number[],
  count: SampleSize,
): Result.Result<Statistics, ScorecardError> => {
  const indices = orderStatisticIndices[count];
  const lower = sorted[indices.lower];
  const median = sorted[indices.median];
  const upper = sorted[indices.upper];
  if (lower === undefined || median === undefined || upper === undefined) {
    return sampleCountFailure(count);
  }
  return Result.succeed({ lower, median, upper });
};
const toMicroseconds = (milliseconds: number): number =>
  Math.max(1, Math.round(milliseconds * microsecondsPerMillisecond));
const pairRatio = (candidateMs: number, baselineMs: number): number =>
  toMicroseconds(candidateMs) / toMicroseconds(baselineMs);
export const pairedInterval = (
  ratios: readonly number[],
  limit: number,
): Result.Result<OrderInterval, ScorecardError> =>
  Result.gen(function* () {
    const cohort = yield* decodeCohort(ratios);
    const bound = yield* mapSchemaResult(decodeLimit(limit), "InvalidLimit");
    const interval = yield* orderStatistics(cohort.sorted, cohort.count);
    return {
      count: cohort.count,
      ...interval,
      passed: interval.upper <= bound + ratioTolerance,
      limit: bound,
    };
  });
const decodeWorkloadWithLimit = (
  workload: WorkloadClass,
): Result.Result<WorkloadLimit, ScorecardError> =>
  Result.map(mapSchemaResult(decodeWorkload(workload), "InvalidWorkload"), (valid) => ({
    workload: valid,
    limit: workloadLimits[valid],
  }));
export const evaluatePairs = (
  pairs: readonly PairTiming[],
  workload: WorkloadClass,
): Result.Result<{ readonly wall: OrderInterval; readonly cpu: OrderInterval }, ScorecardError> =>
  Result.gen(function* () {
    const { limit } = yield* decodeWorkloadWithLimit(workload);
    const validPairs = yield* mapSchemaResult(decodePairs(pairs), "InvalidPair");
    const wallRatios = validPairs.map((pair) =>
      pairRatio(pair.candidateWallMs, pair.baselineWallMs),
    );
    const cpuRatios = validPairs.map((pair) => pairRatio(pair.candidateCpuMs, pair.baselineCpuMs));
    const wall = yield* pairedInterval(wallRatios, limit);
    const cpu = yield* pairedInterval(cpuRatios, limit);
    return { wall, cpu };
  });
const compareUnits = (left: string, right: string): number => {
  if (left < right) {
    return sortBefore;
  }
  if (left > right) {
    return sortAfter;
  }
  return 0;
};
const uniqueSorted = (units: readonly string[]): readonly string[] =>
  [...new Set(units)].toSorted(compareUnits);
const ratioOr = (numerator: number, denominator: number, empty: number): number =>
  denominator === 0 ? empty : numerator / denominator;
const scoreUnits = (required: readonly string[], selected: readonly string[]) => {
  const requiredSet = new Set(required);
  const selectedSet = new Set(selected);
  const missedUnits = required.filter((unit) => !selectedSet.has(unit)).length;
  const excessUnits = selected.filter((unit) => !requiredSet.has(unit)).length;
  const matched = required.filter((unit) => selectedSet.has(unit)).length;
  const recall = ratioOr(matched, required.length, 1);
  const precision = ratioOr(matched, selected.length, required.length === 0 ? 1 : 0);
  const amplification = ratioOr(selected.length, required.length, 0);
  return { missedUnits, excessUnits, recall, precision, amplification };
};
export const computeScorecard = (
  input: ScorecardInput,
): Result.Result<ReuseScorecard, ScorecardError> =>
  Result.gen(function* () {
    const entry = yield* mapSchemaResult(decodeScorecardInput(input), "InvalidScorecard");
    const required = uniqueSorted(entry.requiredUnits);
    const selected = uniqueSorted(entry.selectedUnits);
    const scores = scoreUnits(required, selected);
    const wrongSkip = scores.missedUnits > 0 || !entry.cleanEquivalent;
    return {
      ...entry,
      requiredUnits: required,
      selectedUnits: selected,
      ...scores,
      wrongSkip,
    };
  });
const formatRatio = (value: number): string => `${value.toFixed(ratioDigits)}×`;
const formatPercent = (value: number): string =>
  `${(value * percentScale).toFixed(percentDigits)}%`;
const formatInterval = (interval: OrderInterval): string =>
  `${formatRatio(interval.median)} [${interval.lower.toFixed(ratioDigits)}, ${interval.upper.toFixed(ratioDigits)}]`;
const boundReason = (kind: "wall" | "cpu", interval: OrderInterval): string =>
  `${kind}: upper bound ${formatRatio(interval.upper)} exceeds ${formatRatio(interval.limit)} limit`;
const hasExcessWithoutRequired = (scorecard: ReuseScorecard): boolean =>
  scorecard.requiredUnits.length === 0 && scorecard.selectedUnits.length > 0;
const qualificationReasons = (
  wall: OrderInterval,
  cpu: OrderInterval,
  scorecard: ReuseScorecard,
): readonly string[] => [
  ...(wall.passed ? [] : [boundReason("wall", wall)]),
  ...(cpu.passed ? [] : [boundReason("cpu", cpu)]),
  ...(scorecard.missedUnits > 0
    ? [`correctness: missed ${scorecard.missedUnits} required unit(s)`]
    : []),
  ...(hasExcessWithoutRequired(scorecard) ? ["Empty required set had excess selections"] : []),
  ...(scorecard.cleanEquivalent ? [] : ["correctness: result differs from the clean reference"]),
];
export const qualify = (
  pairs: readonly PairTiming[],
  workload: WorkloadClass,
  scorecardInput: Omit<ScorecardInput, "workload">,
): Result.Result<QualificationVerdict, ScorecardError> =>
  Result.gen(function* () {
    const { wall, cpu } = yield* evaluatePairs(pairs, workload);
    const scorecard = yield* computeScorecard({ ...scorecardInput, workload });
    const reasons = qualificationReasons(wall, cpu, scorecard);
    const passed =
      wall.passed &&
      cpu.passed &&
      !scorecard.wrongSkip &&
      scorecard.cleanEquivalent &&
      scorecard.missedUnits === 0 &&
      !hasExcessWithoutRequired(scorecard);
    return { wall, cpu, scorecard, passed, reasons };
  });
export const formatSummary = (verdict: QualificationVerdict): string => {
  const { wall, cpu, scorecard, passed, reasons } = verdict;
  const outcome = passed ? "PASS" : `FAIL (${reasons.join("; ")})`;
  return `${scorecard.workload}: wall ${formatInterval(wall)} ≤ ${formatRatio(wall.limit)}, cpu ${formatInterval(cpu)} ≤ ${formatRatio(cpu.limit)}, R=${scorecard.requiredUnits.length} S=${scorecard.selectedUnits.length}, missed=${scorecard.missedUnits} excess=${scorecard.excessUnits}, recall=${formatPercent(scorecard.recall)} precision=${formatPercent(scorecard.precision)} amplification=${formatRatio(scorecard.amplification)} - ${outcome}`;
};
