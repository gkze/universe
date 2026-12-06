import * as Testing from "@universe/effect-bun/Testing";
import { checkHealth, checkinOverSocket, libraryEnv, makeTangramNativeMemory } from "#client";
import { describe, expect } from "bun:test";
import { encodeTangramValue, tgRef } from "#tangram-arg";
import { Effect } from "effect";
import type { TangramClient } from "#client";

describe("tangram native Effect service helpers", () => {
  Testing.effect(
    "encodeTangramValue serializes artifact refs, nested objects, arrays, and omits undefined fields",
    () =>
      Effect.sync(() => {
        expect(
          encodeTangramValue({
            tool: tgRef("fil_01tool"),
            files: {
              "a.toml": tgRef("fil_01a"),
              "b/c.toml": tgRef("fil_01b"),
            },
            argsBefore: ["lint", "--offline"],
            optionalMissing: undefined,
          }),
        ).toBe(
          '{ "tool": fil_01tool, "files": { "a.toml": fil_01a, "b/c.toml": fil_01b }, "argsBefore": ["lint", "--offline"] }',
        );
        expect(encodeTangramValue({})).toBe("{}");
      }),
  );

  Testing.effect(
    "makeTangramNativeMemory satisfies checkHealth and checkinOverSocket without a daemon",
    () =>
      Effect.gen(function* () {
        const { layer, state } = makeTangramNativeMemory("0.0.0-test");
        const fakeClient: TangramClient = {
          tgBin: "tg",
          tgDir: "/tmp/tg",
          socketPath: "/tmp/tg/socket",
          clientEnv: {},
          repoRoot: "/repo",
        };
        const result = yield* Effect.gen(function* () {
          const health = yield* checkHealth(fakeClient.socketPath);
          const artifact = yield* checkinOverSocket(fakeClient, "/repo/mise.toml");
          return { health, artifact };
        }).pipe(Effect.provide(layer));

        expect(result.health.version).toBe("0.0.0-test");
        expect(result.artifact).toBe("fil_mem_1");
        expect(state.healthSockets).toEqual(["/tmp/tg/socket"]);
        expect(state.checkedInPaths).toEqual(["/repo/mise.toml"]);
      }),
  );

  Testing.effect("libraryEnv selects DYLD_LIBRARY_PATH on macOS and LD_LIBRARY_PATH on Linux", () =>
    Effect.sync(() => {
      expect(libraryEnv("darwin", "/opt/lib")).toEqual({ DYLD_LIBRARY_PATH: "/opt/lib" });
      expect(libraryEnv("linux", "/opt/lib")).toEqual({ LD_LIBRARY_PATH: "/opt/lib" });
    }),
  );
});
