/**
 * Exercise two-evaluator shared reuse through the real compiled Isomer engine
 * binary, compare every observation with an independent fresh evaluation, feed
 * the observed counts into Scorecard.computeScorecard and cross-check the stale
 * selector-read replacement contract against Reuse.lean.
 *
 * Engine protocol (verify against the Blood worker implementation in owner.blood):
 *
 *   <engine> shared-reuse <scenario>
 *
 * Scenarios: cold, cross-evaluator, equal-output, branch-switch, revert,
 * policy-mismatch. Prints one SharedMetrics JSON object on stdout and exits zero:
 *
 *   {
 *     "value_hash": "<64 hex>",
 *     "reused": <bool>,
 *     "child_executions": <count>,
 *     "parent_executions": <count>,
 *     "fresh_equal": <bool>
 *   }
 *
 * Counts describe the measured evaluation after any scenario preparation:
 * - cold: empty cache; the child and parent each execute once, with reused
 *   false and fresh_equal true.
 * - cross-evaluator: the rule evaluator populates the cache, then the
 *   transform evaluator reuses the shared child but executes its own parent.
 *   The second evaluation has child_executions = 0, parent_executions = 1,
 *   reused = false and fresh_equal true.
 * - equal-output: the child input changes while its output stays equal; the
 *   child reruns once and the parent reuses its answer. child_executions = 1,
 *   parent_executions = 0, reused = true and fresh_equal true.
 * - branch-switch: the selected branch changes; the right child and the parent
 *   both execute to replace the stale branch trace. child_executions = 1,
 *   parent_executions = 1, reused = false and fresh_equal true.
 * - revert: evaluate state A, then B, then A; the cached A child validates, so
 *   child_executions = 0 while the parent executes once to replace the right
 *   branch trace: parent_executions = 1, reused = false and fresh_equal true.
 * - policy-mismatch: a trusted-host result is cached, then an isolated caller
 *   evaluates the same world. The policy mismatch refuses both cached records:
 *   child_executions = 1, parent_executions = 1, reused = false and
 *   fresh_equal true.
 */
import * as Scorecard from "#Scorecard";
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path, Result, Schema } from "effect";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { expect } from "bun:test";

const timeout = "60 seconds";
const leanTimeout = "30 seconds";
const leftSlot = 1;
const rightSlot = 2;
const selectGoal = 3;
const negateGoal = 4;
const hex32Pattern = /^[a-f0-9]{64}$/u;

const nonNegative = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
);
const Scenario = Schema.Literals([
  "cold",
  "cross-evaluator",
  "equal-output",
  "branch-switch",
  "revert",
  "policy-mismatch",
]);
type Scenario = typeof Scenario.Type;
const SharedMetrics = Schema.Struct({
  value_hash: Schema.String.check(Schema.isPattern(hex32Pattern)),
  reused: Schema.Boolean,
  child_executions: nonNegative,
  parent_executions: nonNegative,
  fresh_equal: Schema.Boolean,
});
type SharedMetrics = typeof SharedMetrics.Type;
const decodeMetrics = Schema.decodeEffect(Schema.fromJsonString(SharedMetrics), {
  onExcessProperty: "error",
});

type ScenarioCase = {
  readonly scenario: Scenario;
  readonly workload: Scorecard.WorkloadClass;
  readonly requiredUnits: readonly string[];
  readonly childExecutions: number;
  readonly parentExecutions: number;
  readonly reused: boolean;
};
const scenarios: readonly ScenarioCase[] = [
  {
    scenario: "cold",
    workload: "unchanged",
    requiredUnits: ["child", "parent"],
    childExecutions: 1,
    parentExecutions: 1,
    reused: false,
  },
  {
    scenario: "cross-evaluator",
    workload: "unchanged",
    requiredUnits: ["parent"],
    childExecutions: 0,
    parentExecutions: 1,
    reused: false,
  },
  {
    scenario: "equal-output",
    workload: "edit",
    requiredUnits: ["child"],
    childExecutions: 1,
    parentExecutions: 0,
    reused: true,
  },
  {
    scenario: "branch-switch",
    workload: "edit",
    requiredUnits: ["child", "parent"],
    childExecutions: 1,
    parentExecutions: 1,
    reused: false,
  },
  {
    scenario: "revert",
    workload: "revert",
    requiredUnits: ["parent"],
    childExecutions: 0,
    parentExecutions: 1,
    reused: false,
  },
  {
    scenario: "policy-mismatch",
    workload: "edit",
    requiredUnits: ["child", "parent"],
    childExecutions: 1,
    parentExecutions: 1,
    reused: false,
  },
];

const enginePath = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return yield* fs.realPath(path.resolve(import.meta.dir, "../.build/current/engine"));
});

const fixture = Effect.gen(function* () {
  const engine = yield* enginePath;
  const run = (scenario: Scenario) =>
    Run.text(ChildProcess.make(engine, ["shared-reuse", scenario], { stdin: "ignore" })).pipe(
      Effect.flatMap(decodeMetrics),
    );
  return { engine, run };
});

const executedUnits = (report: SharedMetrics): readonly string[] => {
  const units: string[] = [];
  if (report.child_executions > 0) {
    units.push("child");
  }
  if (report.parent_executions > 0) {
    units.push("parent");
  }
  return units;
};

const scorecardInput = (item: ScenarioCase, report: SharedMetrics): Scorecard.ScorecardInput => {
  const executions = [report.child_executions, report.parent_executions];
  const reusedNodes = executions.filter((count) => count === 0).length;
  const demanded = item.requiredUnits.length;
  return {
    workload: item.workload,
    requiredUnits: [...item.requiredUnits],
    selectedUnits: [...executedUnits(report)],
    cleanEquivalent: report.fresh_equal,
    uniqueComputations: demanded,
    demandedOccurrences: demanded,
    reusedNodes,
    recomputedNodes: report.child_executions + report.parent_executions,
    restoredOutputs: 0,
    omittedInvocations: 0,
    coalescedWaits: 0,
    bytesRead: 0,
    bytesWritten: 0,
    bytesRetained: 0,
  };
};

const verifyScorecard = (item: ScenarioCase, report: SharedMetrics): void => {
  const scored = Scorecard.computeScorecard(scorecardInput(item, report));
  expect(Result.isSuccess(scored)).toBe(true);
  const scorecard = Result.getOrThrow(scored);
  expect(scorecard.missedUnits).toBe(0);
  expect(scorecard.excessUnits).toBe(0);
  expect(scorecard.wrongSkip).toBe(false);
  expect(scorecard.cleanEquivalent).toBe(true);
};

const verifyIdentity = (report: SharedMetrics): void => {
  expect(report.fresh_equal).toBe(true);
};
const verifyCounts = (item: ScenarioCase, report: SharedMetrics): void => {
  expect(report.child_executions).toBe(item.childExecutions);
  expect(report.parent_executions).toBe(item.parentExecutions);
  expect(report.reused).toBe(item.reused);
};
const verifyScenario = (item: ScenarioCase, report: SharedMetrics): void => {
  verifyIdentity(report);
  verifyCounts(item, report);
  verifyScorecard(item, report);
};

const distinctOutcomes = ["cold", "cross-evaluator", "branch-switch"] as const;

const verifyDistinctOutcomes = (reports: ReadonlyMap<Scenario, SharedMetrics>): void => {
  const hashes = distinctOutcomes.map((scenario) => reports.get(scenario)?.value_hash ?? "");
  for (const hash of hashes) {
    expect(hash).toMatch(hex32Pattern);
  }
  expect(new Set(hashes).size).toBe(distinctOutcomes.length);
};

Testing.effect("shared reuse scenarios match their fresh evaluations and score cleanly", () =>
  Effect.gen(function* () {
    const { run } = yield* fixture;
    const reports = new Map<Scenario, SharedMetrics>();
    for (const item of scenarios) {
      const report = yield* run(item.scenario);
      verifyScenario(item, report);
      reports.set(item.scenario, report);
    }
    verifyDistinctOutcomes(reports);
  }).pipe(Effect.timeout(timeout)),
);

const Sample = Schema.Struct({
  left: Schema.Boolean,
  file: Schema.NullOr(Schema.String),
  trace: Schema.NonEmptyArray(Schema.Tuple([Schema.Int, Schema.Boolean])),
  hits: Schema.Int,
});
const decodeSamples = Schema.decodeEffect(Schema.fromJsonString(Schema.NonEmptyArray(Sample)), {
  onExcessProperty: "error",
});
const expectedHits = [0, 1, selectGoal, 1, negateGoal, 0, negateGoal, 1];

Testing.effect("the Lean reference confirms stale selector reads are replaced", () =>
  Effect.gen(function* () {
    const oracle = ChildProcess.make("lean", [
      "-j1",
      "-DwarningAsError=true",
      "--run",
      `${import.meta.dir}/Reuse.lean`,
    ]);
    const samples = yield* Run.text(oracle).pipe(Effect.flatMap(decodeSamples));
    expect(samples.map(({ hits }) => hits)).toEqual(expectedHits);
    for (const sample of samples) {
      const goals = sample.trace.map(([goal]) => goal);
      expect(goals).toEqual([0, sample.left ? leftSlot : rightSlot, selectGoal, negateGoal]);
    }
  }).pipe(Effect.timeout(leanTimeout)),
);
