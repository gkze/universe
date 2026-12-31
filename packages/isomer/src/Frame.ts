/**
 * Adapt Native’s generated call schema for Rules. Send each
 * request to Evaluate and keep the generation in use until the worker exits.
 */
import { Deferred, Effect, Fiber, Schema, Semaphore, Struct } from "effect";
import { Native, NativeLive, Schemas } from "#Native";
import { enginePath, reader } from "#Generation";
import { BloodError } from "@universe/blood-effect/Runtime";
import type { Route } from "#Schema";
// oxlint-disable-next-line import/no-nodejs-modules -- Bun exposes workerData and exit status through worker_threads.
import { Worker } from "node:worker_threads";

// The worker allocates the only writable field after receiving the call.
export const Frame = Schema.Struct(Struct.omit(Schemas.isomer_call.input.fields, ["output"]));
export const Fault = Schema.Struct({
  operation: Schema.String,
  cause: Schema.String,
  trap: Schema.optionalKey(Schema.Number),
});
const result = Schema.Union([Schema.String, Fault]);
const failure = (cause: unknown) => new BloodError({ operation: "worker", cause });

const decodeExit = (value: unknown, code: number): string | BloodError => {
  if (!Schema.is(result)(value)) {
    return failure(`Worker exited without a valid result (${code})`);
  }
  if (typeof value !== "string") {
    return new BloodError(value);
  }
  return code === 0 ? value : failure(`Worker failed during shutdown (${code})`);
};

const invoke = Effect.fn("Isomer.invoke")(function* (frame: typeof Frame.Type) {
  const completed = yield* Deferred.make<string, BloodError>();
  yield* Effect.try({
    try: () => {
      const worker = new Worker(new URL("Evaluate.ts", import.meta.url), { workerData: frame });
      const state: { reply?: unknown; error?: BloodError } = {};
      worker.once("message", (value: unknown) => {
        state.reply = value;
      });
      worker.once("error", (cause) => {
        state.error = failure(cause);
      });
      worker.once("exit", (code) => {
        const outcome = state.error ?? decodeExit(state.reply, code);
        Deferred.doneUnsafe(
          completed,
          outcome instanceof BloodError ? Effect.fail(outcome) : Effect.succeed(outcome),
        );
      });
    },
    catch: failure,
  });
  return yield* Deferred.await(completed);
});

const nativeLimit = Effect.flatMap(Native, (api) => api.isomer_frame_limit()).pipe(
  Effect.provide(NativeLive),
);

export const frameLimit = Effect.scoped(Effect.andThen(reader, nativeLimit));

// A synchronous foreign call cannot yield to Bun. Bound concurrent workers
// and let admitted calls release their own native scopes even if the waiting
// fiber is interrupted. Waiting for admission remains interruptible.
const workers = Semaphore.makeUnsafe(navigator.hardwareConcurrency);
const submit = Effect.fn("Isomer.submit")(function* (
  operation: typeof Route.Type,
  payload: Uint8Array<ArrayBuffer>,
) {
  const limit = yield* nativeLimit;
  const route = new TextEncoder().encode(JSON.stringify(operation));
  // Retain one byte of overflow for native rejection. A subarray alone can
  // clone the entire backing store, or share it across the native call.
  const owned = {
    route,
    payload: Uint8Array.from(payload.subarray(0, limit + 1)),
  };
  return yield* invoke(owned).pipe(Effect.uninterruptible, workers.withPermits(1));
});

// For public calls the detached fiber owns the read lock until native exit.
// Cancellation interrupts admission and releases the caller immediately.
const single = Effect.fn("Isomer.single")(
  function* (
    payload: Uint8Array<ArrayBuffer>,
    operation: Extract<typeof Route.Type, string> | { readonly root: string },
  ) {
    if (typeof operation === "string") {
      yield* reader;
      return yield* submit(operation, payload);
    }
    if (!operation.root.isWellFormed()) {
      return yield* failure("Invalid Unicode in root");
    }
    return yield* submit(
      { Evaluate: { root: operation.root, engine: yield* enginePath } },
      payload,
    );
  },
  Effect.scoped,
  (call) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const task = yield* Effect.forkDetach(Effect.interruptible(call));
        return yield* restore(Fiber.join(task)).pipe(
          Effect.onInterrupt(() => Effect.forkDetach(Fiber.interrupt(task))),
        );
      }),
    ),
);

export const planFrame = (payload: Uint8Array<ArrayBuffer>): ReturnType<typeof single> =>
  single(payload, "Plan");

export const evaluateFrame = Effect.fn("Isomer.evaluateFrame")(function* (
  payload: Uint8Array<ArrayBuffer>,
  root?: string,
) {
  return yield* single(payload, root === undefined ? "Fresh" : { root });
});
