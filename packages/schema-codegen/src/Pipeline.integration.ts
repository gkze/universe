/**
 * End-to-end integration tests for `@universe/schema-codegen` exercising the
 * full in-memory pipeline: Hyperjump -> SchemaPlan -> Oxc AST -> oxfmt ->
 * oxlint-effect -> tsrs-effect (without writing to the target path).
 */
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Layer, Path, Result } from "effect";
import { describe, expect } from "bun:test";
import { Hyperjump } from "@universe/hyperjump-effect";
import { Oxlint } from "@universe/oxlint-effect";
import { Tsrs } from "@universe/tsrs-effect";
import { generateSchemaModule } from "#Pipeline";

const fullLayer = Layer.mergeAll(Hyperjump.layer, Oxlint.layer, Tsrs.layer);
const invalidType = 999;

const validThemeSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://example.test/theme.schema.json",
  type: "object",
  properties: {
    palette: { enum: ["catppuccin_latte", "catppuccin_frappe"] },
    enabled: { type: "boolean" },
  },
  required: ["palette"],
  additionalProperties: false,
};

const runValidPipelineTest = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const targetPath = path.resolve("packages/schema-codegen/src/__VirtualGeneratedSchema__.ts");
  const code = yield* generateSchemaModule(validThemeSchema, {
    exportName: "ThemeConfig",
    targetPath,
    schemaURI: "https://example.test/theme.schema.json",
  });
  expect(code).toContain('import { Schema } from "effect";');
  expect(code).toContain("export const ThemeConfig =");
  expect(code).toContain("export type ThemeConfig = typeof ThemeConfig.Type;");
  expect(yield* fs.exists(targetPath)).toBe(false);
}).pipe(Effect.provide(fullLayer));

const runInvalidSchemaTest = Effect.gen(function* () {
  const path = yield* Path.Path;
  const targetPath = path.resolve("packages/schema-codegen/src/__NeverWritten__.ts");
  const outcome = yield* Effect.result(
    generateSchemaModule(
      { $schema: "https://json-schema.org/draft/2020-12/schema", type: invalidType },
      { exportName: "BadSchema", targetPath, schemaURI: "https://example.test/bad.schema.json" },
    ),
  );
  expect(Result.isFailure(outcome)).toBe(true);
  if (Result.isFailure(outcome)) expect(outcome.failure.stage).toBe("hyperjump");
}).pipe(Effect.provide(fullLayer));

describe("schema-codegen end-to-end in-memory pipeline", () => {
  Testing.effect(
    "validates, bundles, emits via Oxc AST, formats, lints, and type-checks in memory",
    () => runValidPipelineTest,
  );
  Testing.effect(
    "rejects invalid JSON Schemas at the Hyperjump gate before emission",
    () => runInvalidSchemaTest,
  );
});
