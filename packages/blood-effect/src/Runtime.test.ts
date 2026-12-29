import * as Testing from "effected/bun/testing";
import { Effect, Option, Schema } from "effect";
import { contract, disjoint, isScalar, isSlice, library, slice } from "#Runtime";
import { describe, expect, test } from "bun:test";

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
            expect(
              yield* invoke("reset", {
                contract: contract(Schema.Number, Schema.Number),
                read: () => 0,
                run: (value) => value,
              }),
            ).toBe(0);
          }),
        );
        yield* Effect.scoped(open);
        expect(events).toEqual(["load", "load", "enter", "leave", "enter", "leave"]);
      }),
  );

  test("rejects shared memory even behind a shadowed buffer", () => {
    const view = new Uint8Array(new SharedArrayBuffer(1));
    Object.defineProperty(view, "buffer", { value: new ArrayBuffer(1) });
    expect(isSlice(view, Uint8Array)).toBe(false);
    const shared = new SharedArrayBuffer(1);
    const disguised = new Uint8Array(shared);
    Object.setPrototypeOf(shared, ArrayBuffer.prototype);
    expect(isSlice(disguised, Uint8Array)).toBe(false);
    const data = new DataView(new ArrayBuffer(1));
    expect(isSlice(data, Uint8Array)).toBe(false);
  });

  test("uses the intrinsic element kind and count even with shadowed properties", () => {
    const view = new BigInt64Array(2);
    Object.defineProperty(view, "length", { value: 99 });
    Object.defineProperty(view, Symbol.toStringTag, { value: Uint8Array });
    expect(isSlice(view, Uint8Array)).toBe(false);
    expect(isSlice(view, BigInt64Array)).toBe(true);
    const [pointer, count] = slice(view);
    expect(pointer).toBe(view);
    expect(count).toBe(2n);
  });
});

test("refuses silent native integer wrapping and float rounding", () => {
  for (const [abi, lower, upper] of [
    [Int8Array, -128, 127],
    [Uint8Array, 0, 255],
    [Int16Array, -32_768, 32_767],
    [Uint16Array, 0, 65_535],
    [Int32Array, -2_147_483_648, 2_147_483_647],
    [Uint32Array, 0, 4_294_967_295],
  ] as const) {
    expect(isScalar(lower, abi)).toBe(true);
    expect(isScalar(upper, abi)).toBe(true);
    expect(isScalar(lower - 1, abi)).toBe(false);
    expect(isScalar(upper + 1, abi)).toBe(false);
    expect(isScalar(0.5, abi)).toBe(false);
  }
  expect(isScalar(2n ** 64n - 1n, BigUint64Array)).toBe(true);
  expect(isScalar(2n ** 64n, BigUint64Array)).toBe(false);
  expect(isScalar(-1n, BigUint64Array)).toBe(false);
  expect(isScalar(2n ** 63n, BigInt64Array)).toBe(false);
  expect(isScalar(-(2n ** 63n), BigInt64Array)).toBe(true);
  expect(isScalar(1, BigInt64Array)).toBe(false);
  expect(isScalar(0.1, Float32Array)).toBe(false);
  expect(isScalar(Math.fround(0.1), Float32Array)).toBe(true);
  expect(isScalar(0.1, Float64Array)).toBe(true);
});

test("checks writable overlaps in bytes including shadowed offsets", () => {
  const words = new Uint32Array(2);
  const bytes = new Uint8Array(words.buffer, 3);
  Object.defineProperty(bytes, "byteOffset", { value: 100 });
  expect(disjoint(words.subarray(0, 1), bytes)).toBe(false);
  expect(disjoint(words.subarray(0, 1), bytes.subarray(1))).toBe(true);
  expect(disjoint(words, bytes.subarray(0, 0))).toBe(true);
});
