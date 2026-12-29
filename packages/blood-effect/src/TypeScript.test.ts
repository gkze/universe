import * as Testing from "effected/bun/testing";
import { Effect } from "effect";
import { expect } from "bun:test";
import { makeChecker } from "#TypeScript";

Testing.effect("formats and checks virtual source without a TypeScript file", () =>
  Effect.gen(function* () {
    const check = yield* makeChecker;
    const file = "Virtual.ts";
    const code = yield* check(file, "export const example=1");
    expect(code).toBe("export const example = 1;\n");
    expect(yield* check(file, code)).toBe(code);
    expect((yield* Effect.flip(check(file, "export const ="))).message).toContain(file);
    const diagnostic = yield* Effect.flip(check(file, "export const x=1"));
    expect(diagnostic.message).toContain("eslint(id-length)");
  }),
);
