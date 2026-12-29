/**
 * Dispatch the goals exposed to CLI and library callers. Keep Build available
 * on a clean checkout and load Rules with its native dependencies on demand.
 */
import { Data, Effect } from "effect";
import type { PlanGoal, RealizeGoal } from "#Declaration";
import type { BuildGoal } from "#Build";
import type { Request } from "#Protocol";
import { buildGoal } from "#Build";

export type RulesGoal = {
  readonly target: "rules";
  readonly request: Request;
  readonly root?: string;
};

export type Goal = RulesGoal | BuildGoal | PlanGoal | RealizeGoal;

class LoadError extends Data.TaggedError("LoadError")<{ readonly cause: unknown }> {}

// A build must be able to restore both generated modules before loading them.
const load = Effect.tryPromise({
  // oxlint-disable-next-line typescript/promise-function-async -- Effect owns the dynamic import.
  try: () => import("#Rules"),
  catch: (cause) => new LoadError({ cause }),
});

const evaluateRules = Effect.fn("Isomer.evaluateRules")(function* (goal: RulesGoal) {
  const { rules } = yield* load;
  return yield* rules(goal.request, goal.root);
});

const evaluatePlan = Effect.fn("Isomer.evaluatePlan")(function* (goal: PlanGoal) {
  const { inspect } = yield* load;
  return yield* inspect(goal);
});

const evaluateArtifact = Effect.fn("Isomer.evaluateArtifact")(function* (goal: RealizeGoal) {
  const { execute } = yield* load;
  return yield* execute(goal);
});

class InvalidGoal extends Data.TaggedError("InvalidGoal") {}

type Checked<Call> = Effect.Effect<
  Effect.Success<Call>,
  Effect.Error<Call> | InvalidGoal,
  Effect.Services<Call>
>;

type Evaluation = Checked<
  ReturnType<
    typeof evaluateRules | typeof evaluatePlan | typeof evaluateArtifact | typeof buildGoal
  >
>;

const artifactRequest = ({ target, plan, state, sources }: RealizeGoal) =>
  plan?.target === "plan" && typeof state === "string" && typeof sources === "string"
    ? evaluateArtifact({ target, plan, state, sources })
    : Effect.fail(new InvalidGoal());

// Capture authority before returning a deferred effect to a mutable caller.
const buildRequest = (target: BuildGoal["target"], { check, fresh }: BuildGoal) =>
  typeof check === "boolean" && typeof fresh === "boolean"
    ? buildGoal({ target, check, fresh })
    : Effect.fail(new InvalidGoal());

export function evaluate(goal: RealizeGoal): Checked<ReturnType<typeof evaluateArtifact>>;
export function evaluate(goal: PlanGoal): ReturnType<typeof evaluatePlan>;
export function evaluate(goal: RulesGoal): ReturnType<typeof evaluateRules>;
export function evaluate(goal: BuildGoal): Checked<ReturnType<typeof buildGoal>>;
export function evaluate(goal: Goal): Evaluation;
export function evaluate(goal: Goal): Evaluation {
  const { target } = goal;
  if (target === "realize") {
    return artifactRequest(goal);
  }
  if (target === "plan") {
    return evaluatePlan(goal);
  }
  if (target === "rules") {
    return evaluateRules(goal);
  }
  return target === "build" || target === "bindings"
    ? buildRequest(target, goal)
    : Effect.fail(new InvalidGoal());
}
