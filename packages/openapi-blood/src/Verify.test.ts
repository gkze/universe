import * as Testing from "effected/bun/testing";
import { Effect } from "effect";
import { digest } from "#Native";
import { expect } from "bun:test";
import { reproduce } from "#Verify";

const first = {
  action: digest("projected action"),
  identity: digest("compiler bytes"),
  path: "first",
} as const;

Testing.effect("two independent executions of the same action must reproduce the compiler", () =>
  Effect.gen(function* () {
    expect(yield* reproduce(first, { ...first, path: "second" })).toMatchObject({
      purpose: "reproducibility",
      workspace: "projected",
      result: "match",
      binaryEqual: true,
    });
    const variants = [{ ...first, path: "second", identity: digest("changed executable") }];
    for (const variant of variants) {
      const failed = yield* Effect.flip(reproduce(first, variant));
      expect(failed.message).toContain("did not reproduce");
      expect(failed.message).toContain(first.action);
    }
  }),
);

Testing.effect("neither the same output nor a different action establishes reproducibility", () =>
  Effect.gen(function* () {
    const variants = [{ ...first, path: "second", action: digest("another workspace") }, first];
    for (const variant of variants) {
      expect((yield* Effect.flip(reproduce(first, variant)))._tag).toBe("InvalidGraph");
      expect((yield* Effect.flip(reproduce(variant, first)))._tag).toBe("InvalidGraph");
    }
  }),
);
