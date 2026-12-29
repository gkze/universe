import { Deferred, Effect, Fiber, FileSystem, Schema, Semaphore } from "effect";
import { Native, NativeLive, Schemas } from "#Native";
import { BloodError } from "@universe/blood-effect/Runtime";
// oxlint-disable-next-line import/no-nodejs-modules -- Bun exposes workerData and exit status through worker_threads.
import { Worker } from "node:worker_threads";
import { reader } from "#Generation";

export const Frame = Schema.Union([
  Schema.Struct({
    operation: Schema.Literal("plan"),
    payload: Schemas.isomer_plan.input.fields.payload,
  }),
  Schema.Struct({
    operation: Schema.Literal("project"),
    payload: Schemas.isomer_project.input.fields.payload,
    root: Schema.String,
    program: Schema.String,
  }),
  Schema.Struct({
    operation: Schema.Literal("evaluate"),
    engine: Schema.String,
    payload: Schemas.isomer_evaluate.input.fields.payload,
    root: Schema.optionalKey(Schema.String),
  }),
]);
export const Fault = Schema.Struct({
  operation: Schema.String,
  cause: Schema.String,
  trap: Schema.optionalKey(Schema.Number),
});
const result = Schema.Union([Schema.Array(Schema.String), Fault]);
const failure = (cause: unknown) => new BloodError({ operation: "worker", cause });

const decodeExit = (value: unknown, code: number): readonly string[] | BloodError => {
  if (!Schema.is(result)(value)) {
    return failure(`Worker exited without a valid result (${code})`);
  }
  if ("operation" in value) {
    return new BloodError(value);
  }
  return code === 0 ? value : failure(`Worker failed during shutdown (${code})`);
};

const invoke = Effect.fn("Isomer.invoke")(function* (frames: readonly (typeof Frame.Type)[]) {
  const completed = yield* Deferred.make<readonly string[], BloodError>();
  yield* Effect.try({
    try: () => {
      const worker = new Worker(new URL("Evaluate.ts", import.meta.url), { workerData: frames });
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
const submit = Effect.fn("Isomer.submit")(function* (frames: readonly (typeof Frame.Type)[]) {
  const limit = yield* nativeLimit;
  // Retain one byte of overflow for native rejection. A subarray alone can
  // clone the entire backing store, or share it across the native call.
  const owned = frames.map((frame) => ({
    ...frame,
    payload: Uint8Array.from(frame.payload.subarray(0, limit + 1)),
  }));
  return yield* invoke(owned).pipe(Effect.uninterruptible, workers.withPermits(1));
});

// Binding projections already run inside their build owner's lock. For
// public calls the detached fiber owns the read lock until native exit.
// Cancellation interrupts admission and releases the caller immediately.
const single = Effect.fn("Isomer.single")(
  function* (frame: Exclude<typeof Frame.Type, { operation: "project" }>) {
    yield* reader;
    let resolved = frame;
    if (frame.operation === "evaluate" && frame.root !== undefined) {
      const directory = yield* (yield* FileSystem.FileSystem).realPath(
        `${import.meta.dir}/../.build/current`,
      );
      resolved = { ...frame, engine: `${directory}/engine` };
    }
    const [reply] = yield* submit([resolved]);
    if (reply === undefined) {
      return yield* failure("Missing reply");
    }
    return reply;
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
  single({ operation: "plan", payload });

export const evaluateFrame = Effect.fn("Isomer.evaluateFrame")(function* (
  payload: Uint8Array<ArrayBuffer>,
  root?: string,
) {
  return yield* single({
    operation: "evaluate",
    engine: "",
    payload,
    ...(root === undefined ? {} : { root }),
  });
});

export const projectFrames = (
  payloads: readonly Uint8Array<ArrayBuffer>[],
  root: string,
  program: string,
): ReturnType<typeof submit> =>
  submit(payloads.map((payload) => ({ operation: "project", payload, root, program })));
