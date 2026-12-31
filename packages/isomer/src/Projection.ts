/**
 * Supply Bindings with declarations and a single ordered batch of emissions
 * from one scoped engine. Fall back to blood-effect for oversized frames.
 */
import { Effect, FileSystem, Option, Queue, Schema, Stream } from "effect";
import { InvalidExport, runEmitter } from "@universe/blood-effect/Generate";
import { Projection, ProjectionFrame, ProjectionSession } from "#Schema";
import type { Cause } from "effect";
import { ChildProcess } from "effect/process";
import type { Emission } from "@universe/blood-effect/Generate";

const turnTimeout = "30 seconds";
const invalidSession = () =>
  new InvalidExport({ message: "Invalid binding session. Rebuild with mise run isomer:build." });
const session = Schema.decodeEffect(Schema.fromJsonString(ProjectionSession), {
  onExcessProperty: "error",
});
const encode = Schema.encodeEffect(Schema.fromJsonString(Projection));
const decode = Schema.decodeEffect(Schema.fromJsonString(ProjectionFrame), {
  onExcessProperty: "error",
});
const failure = (error: unknown) =>
  new InvalidExport({ message: `Blood projection failed. ${String(error)}` });

// A JS code unit takes at least one UTF-8 byte in JSON. Skip serialization
// for obviously large inputs, then count escaped bytes without the newline.
const frameBytes = Effect.fn("Isomer.frameBytes")(function* (
  { command, input }: Emission,
  program: string,
  limit: number,
) {
  const observation =
    command[0] === "service" ? yield* runEmitter(["observe"], input, program) : input;
  if (observation.length >= limit) {
    return Option.none();
  }
  const request = yield* encode({ arguments: command, input: observation });
  const bytes = new TextEncoder().encode(`${request}\n`);
  return bytes.length <= limit ? Option.some(bytes) : Option.none();
});

const fallback = Effect.fn("Isomer.directProjection")(function* (
  request: Emission,
  program: string,
) {
  const source = yield* runEmitter(request.command, request.input, program);
  return { source, reused: false };
});

const decodeProjection = Effect.fn("Isomer.decodeProjection")(function* (
  result: typeof ProjectionFrame.Type.reply,
  request: Emission,
  program: string,
) {
  if (result === "EmissionLimit" || ("Failure" in result && result.Failure.error === "Limit")) {
    // The transport bound is not a restriction on valid source. Replay
    // the independent tool on the original input, without publishing a hit.
    return yield* fallback(request, program);
  }
  if ("Success" in result) {
    return result.Success;
  }
  const diagnostic =
    "Rejected" in result ? result.Rejected.diagnostic : JSON.stringify(result.Failure.error);
  return yield* new InvalidExport({ message: diagnostic });
});

const openSession = Effect.fn("Isomer.openSession")(function* (
  engine: string,
  program: string,
  root: string,
) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory(root, { recursive: true, mode: 0o700 });
  const directory = yield* fs.realPath(root);
  // A cold publication needs scratch space. Register it before the child
  // so interruption releases the process before removing its files.
  const scratch = yield* fs.makeTempDirectoryScoped({ directory, prefix: "worker-" });
  const inputQueue = yield* Queue.bounded<Uint8Array, Cause.Done>(1);
  const child = yield* ChildProcess.make(engine, ["bindings", directory, program], {
    env: { PATH: "", TMPDIR: scratch },
    extendEnv: false,
    stdin: Stream.fromQueue(inputQueue),
    stderr: "ignore",
  });
  const pull = yield* Stream.toPull(
    child.stdout.pipe(Stream.decodeText(), Stream.splitLines, Stream.rechunk(1)),
  );
  const read = pull.pipe(
    Effect.map(([line]) => line),
    Effect.catchTag("Done", () =>
      Effect.fail(
        new InvalidExport({
          message: "Missing binding reply. Rebuild with mise run isomer:build.",
        }),
      ),
    ),
    Effect.timeout(turnTimeout),
  );
  const close = Effect.gen(function* () {
    yield* Queue.end(inputQueue);
    if ((yield* read) !== "") {
      yield* new InvalidExport({ message: "Expected the end of the binding batch" });
    }
    const extra = yield* pull.pipe(
      Effect.as(true),
      Effect.catchTag("Done", () => Effect.succeed(false)),
    );
    if (extra || (yield* child.exitCode) !== 0) {
      yield* new InvalidExport({ message: "Unexpected binding worker output or exit" });
    }
  }).pipe(Effect.timeout(turnTimeout));
  return { inputQueue, read, close };
});

export const projections = Effect.fn("Isomer.projections")(function* (
  generation: string,
  root: string,
) {
  const program = `${generation}/blood-effect`;
  const { inputQueue, read, close } = yield* openSession(`${generation}/engine`, program, root);
  const { declarations, limit } = yield* session(yield* read).pipe(
    Effect.mapError(invalidSession),
    Effect.filterOrFail((hello) => hello.limit > 0, invalidSession),
  );
  // Demand the next projection only after its predecessor, including any
  // direct fallback, succeeds. Check for a clean exit before publication.
  let workerEmissions = 0;
  const emit = (requests: readonly Emission[]) =>
    Effect.gen(function* () {
      // Only requests that cross the pipe consume a reply index.
      let index = 0;
      const results = yield* Effect.forEach(
        requests,
        Effect.fn(function* (emission: Emission) {
          const bytes = yield* frameBytes(emission, program, limit);
          if (Option.isNone(bytes)) {
            return yield* fallback(emission, program);
          }
          yield* Queue.offer(inputQueue, bytes.value).pipe(Effect.timeout(turnTimeout));
          const { reply, index: received } = yield* decode(yield* read);
          if (received !== index) {
            return yield* new InvalidExport({ message: "Out-of-order binding reply" });
          }
          index += 1;
          workerEmissions += Number(
            reply === "EmissionLimit" || ("Success" in reply && !reply.Success.reused),
          );
          return yield* decodeProjection(reply, emission, program);
        }),
      );
      yield* close;
      return results;
    }).pipe(Effect.mapError(failure));
  return { declarations, emit, workerEmissions: () => workerEmissions };
}, Effect.mapError(failure));
