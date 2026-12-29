/**
 * One scoped library per batch. Only caller-owned buffers cross the C ABI.
 */
import { Effect, Schema } from "effect";
import { Native, NativeLive } from "#Native";
// oxlint-disable-next-line import/no-nodejs-modules -- Bun exposes the initial structured clone through worker_threads.
import { parentPort, workerData } from "node:worker_threads";
import { BloodError } from "@universe/blood-effect/Runtime";
import type { Fault } from "#Frame";
import { Frame } from "#Frame";

const encoder = new TextEncoder();
const dispatch = Effect.fn("Isomer.dispatch")(function* (
  frame: typeof Frame.Type,
  output: Uint8Array<ArrayBuffer>,
) {
  const api = yield* Native;
  if (frame.operation === "plan") {
    return yield* api.isomer_plan({ payload: frame.payload, output });
  }
  const { payload, root } = frame;
  if (root !== undefined && !root.isWellFormed()) {
    return yield* new BloodError({ operation: "encode root", cause: "Invalid Unicode" });
  }
  return yield* frame.operation === "project"
    ? api.isomer_project({
        payload,
        root: encoder.encode(root),
        program: encoder.encode(frame.program),
        output,
      })
    : api.isomer_evaluate({
        payload,
        root: encoder.encode(root),
        engine: encoder.encode(frame.engine),
        output,
      });
});

const call = Effect.fn("Isomer.call")(function* (frame: typeof Frame.Type) {
  const api = yield* Native;
  const output = new Uint8Array(yield* api.isomer_frame_limit());
  const count = yield* dispatch(frame, output);
  if (count === 0 || count >= output.length) {
    return yield* new BloodError({ operation: "read reply", cause: "Invalid frame length" });
  }
  return yield* Effect.try({
    try: () => new TextDecoder("utf-8", { fatal: true }).decode(output.subarray(0, count)),
    catch: (cause) => new BloodError({ operation: "read reply", cause }),
  });
});

const evaluate = Schema.decodeUnknownEffect(Schema.Array(Frame))(workerData).pipe(
  Effect.flatMap((frames) => Effect.forEach(frames, call)),
  Effect.provide(NativeLive),
);

const fault = (error: Effect.Error<typeof evaluate>): typeof Fault.Type =>
  error instanceof BloodError
    ? {
        operation: error.operation,
        cause: String(error.cause),
        ...(error.trap === undefined ? {} : { trap: error.trap }),
      }
    : { operation: "decode frame", cause: error.message };

const reply = Effect.runSync(
  Effect.match(evaluate, { onSuccess: (value) => value, onFailure: fault }),
);
// oxlint-disable-next-line unicorn/require-post-message-target-origin -- A private MessagePort has no target origin.
parentPort?.postMessage(reply);
