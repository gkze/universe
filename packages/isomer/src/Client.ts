import { Data, Effect } from "effect";
import type { BuildGoal } from "#Build";
import type { PlanGoal } from "#Declaration";
import type { Request } from "#Protocol";
import { buildGoal } from "#Build";

export type RulesGoal = {
  readonly target: "rules";
  readonly request: Request;
  readonly root?: string;
};

export type Goal = RulesGoal | BuildGoal | PlanGoal;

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

class InvalidGoal extends Data.TaggedError("InvalidGoal") {}

type Checked<Call> = Effect.Effect<
  Effect.Success<Call>,
  Effect.Error<Call> | InvalidGoal,
  Effect.Services<Call>
>;

type Evaluation = Checked<
  ReturnType<typeof evaluateRules | typeof evaluatePlan | typeof buildGoal>
>;

export function evaluate(goal: PlanGoal): ReturnType<typeof evaluatePlan>;
export function evaluate(goal: RulesGoal): ReturnType<typeof evaluateRules>;
export function evaluate(goal: BuildGoal): Checked<ReturnType<typeof buildGoal>>;
export function evaluate(goal: Goal): Evaluation;
export function evaluate(goal: Goal): Evaluation {
  const { target } = goal;
  if (target === "plan") {
    return evaluatePlan(goal);
  }
  if (target === "rules") {
    return evaluateRules(goal);
  }
  if (target === "build" || target === "bindings") {
    // Capture authority before returning a deferred effect to a mutable caller.
    const { check, fresh } = goal;
    if (typeof check === "boolean" && typeof fresh === "boolean") {
      return buildGoal({ target, check, fresh });
    }
  }
  return Effect.fail(new InvalidGoal());
}
