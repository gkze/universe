import { Data, Effect, Schema } from "effect";
import type { Failure, Request } from "#Protocol";
import { Planned, Proposal } from "#Schema";
import { decodeReply, encodeRequest } from "#Protocol";
import { evaluateFrame, frameLimit, planFrame } from "#Frame";
import { Declaration } from "#Declaration";
import type { PlanGoal } from "#Declaration";

export class EvaluationError extends Data.TaggedError("EvaluationError")<{
  readonly error: Failure;
}> {}

const encode = Schema.encodeEffect(Schema.fromJsonString(Proposal), { onExcessProperty: "error" });
const decode = Schema.decodeEffect(Schema.fromJsonString(Planned), { onExcessProperty: "error" });

export const inspect = Effect.fn("Isomer.inspect")(function* (goal: PlanGoal) {
  if (!(goal.artifact instanceof Declaration)) {
    return yield* new EvaluationError({ error: "InvalidRequest" });
  }
  const request = Declaration.request(goal, yield* frameLimit);
  if (request === undefined) {
    return yield* new EvaluationError({ error: "Limit" });
  }
  const payload = yield* encode(request);
  const reply = yield* decode(yield* planFrame(new TextEncoder().encode(payload)));
  if ("Failure" in reply) {
    return yield* new EvaluationError({ error: reply.Failure.error });
  }
  return reply.Success;
});

/** A root selects the shared coordinator. Omit it for fresh evaluation. */
export const rules = Effect.fn("Isomer.rules")(function* (request: Request, root?: string) {
  const payload = yield* encodeRequest(request);
  const response = yield* evaluateFrame(new TextEncoder().encode(payload), root);
  const reply = yield* decodeReply(response);
  if ("Failure" in reply) {
    return yield* new EvaluationError({ error: reply.Failure.error });
  }
  return reply.Success;
});
