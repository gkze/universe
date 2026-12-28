import * as Testing from "effected/bun/testing";
import { Effect, Option } from "effect";
import { describe, expect, test } from "bun:test";
import { isSlice, library, slice } from "#Runtime";

describe("Blood runtime", () => {
  Testing.effect(
    "shares a successful load across scopes and lets a later acquisition recover",
    () =>
      Effect.gen(function* () {
        const events: string[] = [];
        const unavailable = new Error("library is unavailable");
        const symbols = {
          blood_thread_enter: () => {
            events.push("enter");
            return 0;
          },
          blood_thread_leave: () => {
            events.push("leave");
          },
          blood_last_trap_code: () => 0,
        };
        let installed = Option.none<typeof symbols>();
        const open = library(
          () => {
            events.push("load");
            return Option.getOrThrowWith(installed, () => unavailable);
          },
          (_symbols, invoke) => invoke,
        );
        const failure = yield* Effect.flip(Effect.scoped(open));
        expect(failure).toMatchObject({ operation: "load library", cause: unavailable });
        installed = Option.some(symbols);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const invoke = yield* open;
            yield* Effect.scoped(open);
            expect(events).toEqual(["load", "load", "enter"]);
            expect(yield* invoke("reset", { read: () => 0, run: (value) => value })).toBe(0);
          }),
        );
        yield* Effect.scoped(open);
        expect(events).toEqual(["load", "load", "enter", "leave", "enter", "leave"]);
      }),
  );

  test("uses the intrinsic element kind and count even with shadowed properties", () => {
    const view = new BigInt64Array(2);
    Object.defineProperty(view, "length", { value: 99 });
    Object.defineProperty(view, Symbol.toStringTag, { value: "Uint8Array" });
    expect(isSlice(view, "Uint8Array")).toBe(false);
    expect(isSlice(view, "BigInt64Array")).toBe(true);
    const [pointer, count] = slice(view);
    expect(pointer).toBe(view);
    expect(count).toBe(2n);
  });
});
