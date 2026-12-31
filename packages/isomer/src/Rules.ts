/**
 * Implement the evaluation goals that Client loads after bootstrap. Use
 * Protocol and Frame for rules, the planner for inspection and the standalone
 * engine for realization. Decode receipts against the generated Schema.
 */
import { CheckedProposal, Planned, Proposal, Receipt } from "#Schema";
import { Data, Effect, FileSystem, Redacted, Schema, Stream } from "effect";
import type { Failure, Request } from "#Protocol";
import type { PlanRequest, RealizeRequest } from "#Declaration";
import { decodeReply, encodeRequest } from "#Protocol";
import { evaluateFrame, frameLimit, planFrame } from "#Frame";
import { ChildProcess } from "effect/process";
import { Declaration } from "#Declaration";
import { Run } from "effected/commands/Run";
import { enginePath } from "#Generation";

export class EvaluationError extends Data.TaggedError("EvaluationError")<{
  readonly error: Failure;
}> {
  public override get message(): string {
    return typeof this.error === "string" ? this.error : JSON.stringify(this.error);
  }
}

const encode = Schema.encodeEffect(Schema.fromJsonString(Proposal), { onExcessProperty: "error" });
const checked = Schema.encodeEffect(Schema.fromJsonString(CheckedProposal), {
  onExcessProperty: "error",
});
const decode = Schema.decodeEffect(Schema.fromJsonString(Planned), { onExcessProperty: "error" });

const serialize = Effect.fn("Isomer.serialize")(function* (
  request: PlanRequest,
  reads?: RealizeRequest["reads"],
) {
  if (!(request.artifact instanceof Declaration)) {
    return yield* new EvaluationError({ error: "InvalidRequest" });
  }
  const proposal = Declaration.request(request, yield* frameLimit);
  if (proposal === undefined) {
    return yield* new EvaluationError({ error: "Limit" });
  }
  const text = reads === undefined ? yield* encode(proposal) : yield* checked({ proposal, reads });
  return new TextEncoder().encode(text);
});

const receipt = Schema.decodeEffect(Schema.fromJsonString(Receipt), { onExcessProperty: "error" });

const engine = Effect.fn("Isomer.engine")(function* (
  args: readonly (string | Redacted.Redacted)[],
  payload?: Uint8Array,
) {
  const command = ChildProcess.make(yield* enginePath, args, {
    env: { PATH: "" },
    extendEnv: false,
    stdin: payload === undefined ? "ignore" : Stream.make(payload),
  });
  return yield* Run.text(command).pipe(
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
}, Effect.scoped);

// Hold the private expansion for the whole named evaluation, including
// native admission. The tree digest is a caller-supplied trust root.
export const project = Effect.fn("Isomer.project")(function* (state: string, tree: string) {
  const fs = yield* FileSystem.FileSystem;
  const parent = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
  const digest = yield* engine(["project", Redacted.make(state), tree, Redacted.make(parent)]);
  if (digest !== tree) {
    return yield* new EvaluationError({ error: "InvalidRequest" });
  }
  return `${parent}/project`;
});

export const execute = Effect.fn("Isomer.execute")(function* (request: RealizeRequest) {
  const { snapshot, reads } = request;
  if (
    snapshot !== undefined &&
    (typeof snapshot !== "string" || !/^[a-f0-9]{64}$/u.test(snapshot))
  ) {
    return yield* new EvaluationError({ error: "InvalidRequest" });
  }
  const payload = yield* serialize(request.plan, reads);
  const result = yield* engine(
    [
      "realize",
      Redacted.make(request.state),
      Redacted.make(request.sources),
      ...(reads === undefined ? [] : ["--checked"]),
      ...(reads === undefined && snapshot !== undefined ? ["--snapshot"] : []),
      ...(snapshot === undefined ? [] : [snapshot]),
    ],
    payload,
  );
  return yield* receipt(result);
});

export const inspect = Effect.fn("Isomer.inspect")(function* (request: PlanRequest) {
  const payload = yield* serialize(request);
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
