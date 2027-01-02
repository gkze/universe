/**
 * End-to-end tests for `@universe/hyperjump-effect` against the real
 * `@hyperjump/json-schema` runtime (no mocks).
 */
import * as Dialects from "#Dialects";
import * as Hyperjump from "#index";
import * as Testing from "effected/bun/testing";
import { Effect, Result } from "effect";
import { describe, expect } from "bun:test";

const minCodeLength = 3;
const invalidTypeValue = 123;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const hyperjumpTest = (
  name: string,
  body: Effect.Effect<void, Hyperjump.HyperjumpFailure, Hyperjump.Hyperjump>,
) => {
  Testing.effect(name, () => body.pipe(Effect.provide(Hyperjump.Hyperjump.layer)));
};

describe("hyperjump-effect", () => {
  hyperjumpTest(
    "validates schemas and cleans up scoped registrations",
    Effect.gen(function* () {
      const hj = yield* Hyperjump.Hyperjump;
      const uri = "https://example.test/scoped-person.schema.json";
      const [validResult, invalidResult] = yield* Effect.scoped(
        Effect.gen(function* () {
          yield* hj.withRegisteredSchema(
            {
              $schema: Dialects.dialectURIs["draft-2020-12"],
              type: "object",
              properties: { name: { type: "string", minLength: 1 } },
              required: ["name"],
              additionalProperties: false,
            },
            uri,
          );
          const ok = yield* hj.validate(uri, { name: "Ada" }, "FLAG");
          const bad = yield* hj.validate(uri, { name: "" }, "DETAILED");
          return [ok, bad] as const;
        }),
      );
      const afterScope = yield* Effect.result(hj.validate(uri, { name: "Ada" }, "FLAG"));

      expect(validResult.valid).toBe(true);
      expect(invalidResult.valid).toBe(false);
      expect(Result.isFailure(afterScope)).toBe(true);
    }),
  );

  hyperjumpTest(
    "bundles multi-draft schemas into a Compound Schema Document",
    Effect.gen(function* () {
      const hj = yield* Hyperjump.Hyperjump;
      const leafURI = "https://example.test/bundle/leaf-draft07.schema.json";
      const rootURI = "https://example.test/bundle/root-2020-12.schema.json";
      const bundled = yield* Effect.scoped(
        Effect.gen(function* () {
          yield* hj.withRegisteredSchema(
            {
              $schema: Dialects.dialectURIs["draft-07"],
              $id: leafURI,
              type: "string",
              minLength: minCodeLength,
            },
            leafURI,
          );
          yield* hj.withRegisteredSchema(
            {
              $schema: Dialects.dialectURIs["draft-2020-12"],
              $id: rootURI,
              type: "object",
              properties: { code: { $ref: leafURI } },
              required: ["code"],
            },
            rootURI,
          );
          return yield* hj.bundle(rootURI, {
            definitionNamingStrategy: Hyperjump.URI,
          });
        }),
      );

      expect(bundled["$id"]).toBe(rootURI);
      const defs = bundled["$defs"];
      expect(isRecord(defs)).toBe(true);
      if (isRecord(defs)) expect(Object.keys(defs)).toContain(leafURI);
    }),
  );

  hyperjumpTest(
    "compiles a registered schema into a validator",
    Effect.gen(function* () {
      const hj = yield* Hyperjump.Hyperjump;
      const uri = "https://example.test/compile-validator.schema.json";
      const validator = yield* Effect.scoped(
        Effect.gen(function* () {
          yield* hj.withRegisteredSchema(
            {
              $schema: Dialects.dialectURIs["draft-07"],
              type: "integer",
              minimum: 1,
            },
            uri,
          );
          return yield* hj.compileValidator(uri);
        }),
      );

      expect(typeof validator).toBe("function");
      expect(typeof validator.serialize()).toBe("string");
    }),
  );

  hyperjumpTest(
    "classifies InvalidSchemaError and HyperjumpError",
    Effect.gen(function* () {
      const hj = yield* Hyperjump.Hyperjump;
      const invalidSchemaURI = "https://example.test/bad-metaschema.schema.json";
      const missingURI = "https://example.test/missing.schema.json";

      const invalidSchemaResult = yield* Effect.scoped(
        Effect.gen(function* () {
          yield* hj.withRegisteredSchema(
            {
              $schema: Dialects.dialectURIs["draft-2020-12"],
              type: invalidTypeValue,
            },
            invalidSchemaURI,
          );
          return yield* Effect.result(hj.validate(invalidSchemaURI, "x"));
        }),
      );
      const missingResult = yield* Effect.result(hj.validate(missingURI, "x"));

      expect(Result.isFailure(invalidSchemaResult)).toBe(true);
      if (Result.isFailure(invalidSchemaResult))
        expect(invalidSchemaResult.failure._tag).toBe("InvalidSchemaError");

      expect(Result.isFailure(missingResult)).toBe(true);
      if (Result.isFailure(missingResult))
        expect(missingResult.failure._tag).toBe("HyperjumpError");
    }),
  );
});
