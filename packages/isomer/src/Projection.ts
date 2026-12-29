/**
 * Supply Bindings with a cached blood-effect emitter. Send normalized inputs
 * through Frame to the Blood projection store and run the direct emitter
 * when a valid request exceeds the transport limit.
 */
import { Effect, FileSystem, Schema } from "effect";
import { InvalidExport, runEmitter } from "@universe/blood-effect/Generate";
import { Projected, Projection } from "#Schema";
import type { Emission } from "@universe/blood-effect/Generate";
import { projectFrames } from "#Frame";

const encode = Schema.encodeEffect(Schema.fromJsonString(Projection));
const decode = Schema.decodeEffect(Schema.fromJsonString(Projected), { onExcessProperty: "error" });

const decodeProjection = Effect.fn("Isomer.decodeProjection")(function* (
  reply: string,
  request: Emission | undefined,
  program: string,
) {
  const result = yield* decode(reply);
  if ("Success" in result) {
    return result.Success;
  }
  if ("Failure" in result && result.Failure.error === "Limit" && request !== undefined) {
    // The transport bound is not a restriction on valid source. Replay
    // the independent tool on the original input, without publishing a hit.
    const source = yield* runEmitter(request.command, request.input, program);
    return { source, reused: false };
  }
  const diagnostic =
    "Rejected" in result ? result.Rejected.diagnostic : JSON.stringify(result.Failure.error);
  return yield* new InvalidExport({ message: diagnostic });
});

export const projections = Effect.fn("Isomer.projections")(function* (
  program: string,
  root: string,
) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory(root, { recursive: true, mode: 0o700 });
  const directory = yield* fs.realPath(root);
  return (requests: readonly Emission[]) =>
    Effect.gen(function* () {
      const payloads = yield* Effect.forEach(requests, ({ command, input }) =>
        Effect.gen(function* () {
          const observation =
            command[0] === "service" ? yield* runEmitter(["observe"], input, program) : input;
          const request = yield* encode({ arguments: command, input: observation });
          return new TextEncoder().encode(request);
        }),
      );
      const replies = yield* projectFrames(payloads, directory, program);
      return yield* Effect.forEach(replies, (reply, index) =>
        decodeProjection(reply, requests[index], program),
      );
    }).pipe(
      Effect.mapError(
        (error) => new InvalidExport({ message: `Blood projection failed. ${String(error)}` }),
      ),
    );
});
