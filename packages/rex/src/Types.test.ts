import * as Testing from "effected/bun/testing";
import { Effect, Option, Result } from "effect";
import { bindings, readPin } from "#Types";
import type { Schema } from "effect";
import { ScriptedSpawner } from "effected/commands/ScriptedSpawner";
import { expect } from "bun:test";

Testing.effect("the checked-in Lua declaration matches the pin without a running app", () =>
  bindings(false, Option.none()),
);

Testing.effect("the live check rejects changed types and added constraints", () =>
  Effect.gen(function* () {
    const pin = yield* readPin;
    const check = Effect.fn(function* (args: Schema.Json) {
      const stdout = JSON.stringify({ actions: [{ name: pin.title, args }] });
      const fake = ScriptedSpawner.make(() => ({ stdout }));
      return yield* bindings(false, Option.some("app")).pipe(
        Effect.provide(fake.layer),
        Effect.result,
      );
    });
    const args = { type: "object", minProperties: 1, properties: pin.properties };
    expect(Result.isSuccess(yield* check(args))).toBe(true);
    const increase = { type: "number", description: "Step" };
    const changed = { ...args, properties: { ...pin.properties, increase } };
    expect(Result.isFailure(yield* check(changed))).toBe(true);
    expect(Result.isFailure(yield* check({ ...args, required: ["value"] }))).toBe(true);
  }),
);
