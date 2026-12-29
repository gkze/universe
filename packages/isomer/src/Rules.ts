/**
 * Implement the evaluation goals that Client loads after bootstrap. Use
 * Protocol and Frame for rules, the planner for inspection and the standalone
 * engine for realization. Decode receipts against the generated Schema.
 */
import { Data, Effect, Schema, Stream } from "effect";
import type { Failure, Request } from "#Protocol";
import type { PlanGoal, RealizeGoal } from "#Declaration";
import { Planned, Proposal, Receipt } from "#Schema";
import { decodeReply, encodeRequest } from "#Protocol";
import { evaluateFrame, frameLimit, planFrame } from "#Frame";
import { ChildProcess } from "effect/process";
import { Declaration } from "#Declaration";
import { Run } from "effected/commands/Run";
import { reader } from "#Generation";

export class EvaluationError extends Data.TaggedError("EvaluationError")<{
  readonly error: Failure;
}> {}

const encode = Schema.encodeEffect(Schema.fromJsonString(Proposal), { onExcessProperty: "error" });
const decode = Schema.decodeEffect(Schema.fromJsonString(Planned), { onExcessProperty: "error" });

const serialize = Effect.fn("Isomer.serialize")(function* (goal: PlanGoal) {
  if (!(goal.artifact instanceof Declaration)) {
    return yield* new EvaluationError({ error: "InvalidRequest" });
  }
  const request = Declaration.request(goal, yield* frameLimit);
  if (request === undefined) {
    return yield* new EvaluationError({ error: "Limit" });
  }
  return new TextEncoder().encode(yield* encode(request));
});

const receipt = Schema.decodeEffect(Schema.fromJsonString(Receipt), { onExcessProperty: "error" });

export const execute = Effect.fn("Isomer.execute")(function* (goal: RealizeGoal) {
  const payload = yield* serialize(goal.plan);
  yield* reader;
  const command = ChildProcess.make(
    `${import.meta.dir}/../.build/current/engine`,
    ["realize", goal.state, goal.sources],
    {
      env: { PATH: "" },
      extendEnv: false,
      stdin: Stream.make(payload),
    },
  );
  const result = yield* Run.text(command).pipe(
    Effect.catchTag("CommandFailedError", (failure) =>
      Effect.gen(function* () {
        if (failure.stdout !== undefined) {
          const reply = yield* decodeReply(failure.stdout).pipe(Effect.option);
          if (reply._tag === "Some" && "Failure" in reply.value) {
            return yield* new EvaluationError({ error: reply.value.Failure.error });
          }
        }
        return yield* failure;
      }),
    ),
  );
  return yield* receipt(result);
}, Effect.scoped);

export const inspect = Effect.fn("Isomer.inspect")(function* (goal: PlanGoal) {
  const payload = yield* serialize(goal);
  const reply = yield* decode(yield* planFrame(payload));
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
