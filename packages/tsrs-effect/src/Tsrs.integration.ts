/**
 * Real native integration tests for `@universe/tsrs-effect` verifying
 * in-memory virtual-file type-checking without writing files to disk.
 */
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path } from "effect";
import { Tsrs, checkText } from "#index";
import { describe, expect } from "bun:test";

const tsTypeMismatchCode = 2322;

describe("tsrs-effect native integration", () => {
  Testing.effect(
    "accepts valid in-memory TypeScript and rejects type errors without touching disk",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const virtualPath = path.resolve("packages/tsrs-effect/src/__VirtualInMemoryOnly__.ts");

        const validDiags = yield* checkText(
          virtualPath,
          'export const greeting: string = "hello";\n',
        );
        expect(validDiags).toHaveLength(0);

        const invalidDiags = yield* checkText(virtualPath, "export const broken: string = 42;\n");
        expect(invalidDiags.some((item) => item.code === tsTypeMismatchCode)).toBe(true);

        const existsOnDisk = yield* fs.exists(virtualPath);
        expect(existsOnDisk).toBe(false);
      }).pipe(Effect.provide(Tsrs.layer)),
  );
});
