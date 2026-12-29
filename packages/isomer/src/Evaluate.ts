/**
 * Run a batch from Frame in a Bun worker. Borrow caller-owned buffers for
 * the generated Native calls and return replies or a fault before exit.
 */
import { Effect, Schema } from "effect";
import { Native, NativeLive } from "#Native";
// oxlint-disable-next-line import/no-nodejs-modules -- Bun exposes the initial structured clone through worker_threads.
import { parentPort, workerData } from "node:worker_threads";
import { BloodError } from "@universe/blood-effect/Runtime";
import type { Fault } from "#Frame";
import { Frame } from "#Frame";

const call = Effect.fn("Isomer.call")(function* (frame: typeof Frame.Type) {
  const api = yield* Native;
  const output = new Uint8Array(yield* api.isomer_frame_limit());
  const count = yield* api.isomer_call({ ...frame, output });
  if (count === 0 || count >= output.length) {
    return yield* new BloodError({ operation: "read reply", cause: "Invalid frame length" });
  }
  return yield* Effect.try({
    try: () => new TextDecoder("utf-8", { fatal: true }).decode(output.subarray(0, count)),
    catch: (cause) => new BloodError({ operation: "read reply", cause }),
  });
});

const evaluate = Schema.decodeUnknownEffect(Schema.Array(Frame), { onExcessProperty: "error" })(
  workerData,
).pipe(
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
