import * as Testing from "@universe/effect-bun/Testing";
import { bundleHeader, formatBundle } from "#scripts/build-runtime";
import { describe, expect } from "bun:test";
import { Effect } from "effect";

describe("formatBundle", () => {
  Testing.effect("prepends @ts-nocheck header and normalizes trailing newline", () =>
    Effect.sync(() => {
      const output = formatBundle("export const x = 1;\n\n");
      expect(output.startsWith(bundleHeader)).toBe(true);
      expect(output.endsWith("export const x = 1;\n")).toBe(true);
      expect(output.split("\n")[0]).toBe("// @ts-nocheck");
    }),
  );
});
