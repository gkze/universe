#!/usr/bin/env bun
/**
 * Run `tg check` and `tg build ./packages/tangram#verify` against an isolated
 * ephemeral Tangram server managed via `Effect.acquireRelease` + `Scope`, then
 * decode and assert the resulting artifact via `VerifyResultJson`.
 *
 * Usage: tg-verify.ts
 */
import * as Script from "@universe/effect-bun/Script";
import * as Subprocess from "@universe/effect-bun/Subprocess";
import { Array, Console, Data, Effect, Option, Path, Schema } from "effect";
import { TangramNativeLive, acquireEphemeralServer, buildTargetCli, checkHealth } from "#client";
import { Command } from "effect/cli";
import type { VerifyResult } from "#schemas";
import { VerifyResultJson } from "#schemas";

export type { VerifyResult } from "#schemas";

/** Raised when `tg build` does not emit a Tangram file artifact ID or fails assertions. */
export class VerifyError extends Data.TaggedError("VerifyError")<{
  readonly message: string;
}> {}

/**
 * Extract the final `fil_*` artifact ID from `tg build` stdout.
 * @param stdout - Captured stdout from `tg build --view none`.
 * @returns The trailing `fil_*` artifact reference.
 */
export const extractFileId = (stdout: string): Effect.Effect<string, VerifyError> => {
  const lines = stdout
    .trim()
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const last = Array.last(lines);
  if (Option.isNone(last) || !last.value.startsWith("fil_")) {
    const shown = Option.getOrElse(last, () => "<empty>");
    return Effect.fail(new VerifyError({ message: `expected fil_* artifact ID, got: ${shown}` }));
  }
  return Effect.succeed(last.value);
};

/**
 * Decode and assert that the `#verify` artifact JSON reports `{ ok: true }`
 * using `Schema.fromJsonString(VerifyResultSchema)`.
 * @param json - JSON text read from the `#verify` output file.
 * @returns The decoded verification payload.
 */
export const parseVerifyResult = (
  json: string,
): Effect.Effect<VerifyResult, VerifyError | Schema.SchemaError> =>
  Effect.gen(function* () {
    const decoded = yield* Schema.decodeUnknownEffect(VerifyResultJson)(json);
    if (!decoded.ok || !decoded.schemaRejectionVerified || !decoded.memoryLayerVerified) {
      return yield* new VerifyError({
        message: `tangram #verify assertion failed for ${decoded.label}`,
      });
    }
    return decoded;
  });

const runVerify = Effect.fn("tangram.verify")(function* (repoRoot: string) {
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const client = yield* acquireEphemeralServer(repoRoot);
      yield* checkHealth(client.socketPath);
      yield* Subprocess.run([client.tgBin, "--no-remotes", "check", "--locked", "."], {
        cwd: repoRoot,
        env: client.clientEnv,
      });
      const buildOut = yield* buildTargetCli(client, "./packages/tangram#verify", []);
      const fileId = yield* extractFileId(buildOut);
      const artifactJson = yield* Subprocess.output(
        [client.tgBin, "--no-remotes", "read", fileId],
        {
          cwd: repoRoot,
          env: client.clientEnv,
        },
      );
      return yield* parseVerifyResult(artifactJson);
    }),
  ).pipe(Effect.provide(TangramNativeLive));
});

const command = Command.make("tg-verify", {}, () =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const repoRoot = path.resolve(import.meta.dir, "..", "..", "..");
    const result = yield* runVerify(repoRoot);
    yield* Console.log(
      `tangram: check + #verify passed (${result.label}, manifest=${result.manifestFileId})`,
    );
  }),
).pipe(Command.withDescription("Type-check and build packages/tangram#verify with Effect 4"));

Script.main(import.meta, command);
