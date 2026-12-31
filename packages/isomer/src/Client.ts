/**
 * Evaluate rules and artifact requests from the library or CLI. Defer
 * native services until evaluation so the CLI can load before generation.
 */
import { Data, Effect, Result } from "effect";
import type { PlanRequest, RealizeRequest } from "#Declaration";
import type { Request } from "#Protocol";
import { realize } from "#Requests";

export type RulesRequest = {
  readonly target: "rules";
  readonly request: Request;
  readonly root?: string;
};

export type EvaluationRequest = RulesRequest | PlanRequest | RealizeRequest;

class LoadError extends Data.TaggedError("LoadError")<{ readonly cause: unknown }> {}

// A build must be able to restore both generated modules before loading them.
const load = Effect.tryPromise({
  // oxlint-disable-next-line typescript/promise-function-async -- Effect owns the dynamic import.
  try: () => import("#Rules"),
  catch: (cause) => new LoadError({ cause }),
});

export const projectTree = Effect.fn("Isomer.projectTree")(function* (state: string, tree: string) {
  const { project } = yield* load;
  return yield* project(state, tree);
});

const evaluateRules = Effect.fn("Isomer.evaluateRules")(function* (request: RulesRequest) {
  const { rules } = yield* load;
  return yield* rules(request.request, request.root);
});

const evaluatePlan = Effect.fn("Isomer.evaluatePlan")(function* (request: PlanRequest) {
  const { inspect } = yield* load;
  return yield* inspect(request);
});

const evaluateRealize = Effect.fn("Isomer.evaluateRealize")(function* (request: RealizeRequest) {
  const { execute } = yield* load;
  return yield* execute(request);
});

class InvalidRequest extends Data.TaggedError("InvalidRequest") {}

type Checked<Call> = Effect.Effect<
  Effect.Success<Call>,
  Effect.Error<Call> | InvalidRequest,
  Effect.Services<Call>
>;

type Evaluation = Checked<
  ReturnType<typeof evaluateRules | typeof evaluatePlan | typeof evaluateRealize>
>;

const realizeRequest = (request: RealizeRequest) => {
  const captured = Result.try(() => realize(request.plan, request));
  if (Result.isFailure(captured)) {
    return Effect.fail(new InvalidRequest());
  }
  const { plan, state, sources } = captured.success;
  return plan?.target === "plan" && typeof state === "string" && typeof sources === "string"
    ? evaluateRealize(captured.success)
    : Effect.fail(new InvalidRequest());
};

export function evaluate(request: RealizeRequest): Checked<ReturnType<typeof evaluateRealize>>;
export function evaluate(request: PlanRequest): ReturnType<typeof evaluatePlan>;
export function evaluate(request: RulesRequest): ReturnType<typeof evaluateRules>;
export function evaluate(request: EvaluationRequest): Evaluation;
export function evaluate(request: EvaluationRequest): Evaluation {
  const { target } = request;
  if (target === "realize") {
    return realizeRequest(request);
  }
  if (target === "plan") {
    return evaluatePlan(request);
  }
  if (target === "rules") {
    return evaluateRules(request);
  }
  return Effect.fail(new InvalidRequest());
}
