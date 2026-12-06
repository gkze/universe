import * as Testing from "@universe/effect-bun/Testing";
import { Effect, Exit } from "effect";
import { describe, expect } from "bun:test";
import { extractFileId, parseVerifyResult } from "#scripts/tg-verify";

describe("tg-verify helpers", () => {
  Testing.effect("extractFileId returns the trailing fil_* artifact ID", () =>
    Effect.gen(function* () {
      const id = yield* extractFileId("info pcs_123\nfil_01abc?tokens[local][0]=xyz\n");
      expect(id).toBe("fil_01abc?tokens[local][0]=xyz");
    }),
  );

  Testing.effect("extractFileId fails when output has no fil_* ID", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(extractFileId("dir_01abc\n"));
      expect(Exit.isFailure(exit)).toBe(true);
    }),
  );

  Testing.effect("parseVerifyResult accepts a passing #verify JSON payload", () =>
    Effect.gen(function* () {
      const parsed = yield* parseVerifyResult(
        JSON.stringify({
          ok: true,
          label: "universe-tangram",
          schemaRejectionVerified: true,
          memoryLayerVerified: true,
          manifestFileId: "fil_01abc",
        }),
      );
      expect(parsed.ok).toBe(true);
      expect(parsed.label).toBe("universe-tangram");
    }),
  );

  Testing.effect("parseVerifyResult rejects a failing #verify payload", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(
        parseVerifyResult(
          JSON.stringify({
            ok: false,
            label: "universe-tangram",
            schemaRejectionVerified: false,
            memoryLayerVerified: false,
            manifestFileId: "fil_01abc",
          }),
        ),
      );
      expect(Exit.isFailure(exit)).toBe(true);
    }),
  );
});
