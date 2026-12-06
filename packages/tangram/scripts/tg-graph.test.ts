import * as Testing from "@universe/effect-bun/Testing";
import { Effect, Exit } from "effect";
import { describe, expect } from "bun:test";
import { resolveSuites } from "#scripts/tg-graph";

describe("tg-graph helpers", () => {
  Testing.effect("resolveSuites expands fast, all, single suites, and rejects unknown names", () =>
    Effect.gen(function* () {
      const fast = yield* resolveSuites("fast");
      const all = yield* resolveSuites("all");
      const single = yield* resolveSuites("rust");
      const invalid = yield* Effect.exit(resolveSuites("nope"));
      expect(fast).toEqual(["toml", "lua", "shell", "pkl", "ts", "oxlint"]);
      expect(all).toContain("rust");
      expect(all).toContain("swift");
      expect(single).toEqual(["rust"]);
      expect(Exit.isFailure(invalid)).toBe(true);
    }),
  );
});
