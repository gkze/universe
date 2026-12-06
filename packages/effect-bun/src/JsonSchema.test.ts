import * as JsonSchema from "#JsonSchema";
import * as Testing from "#Testing";
import { Effect, Option, Schema } from "effect";
import { describe, expect } from "bun:test";

describe("JsonSchema.fromJson", () => {
  Testing.effect("validates Draft-07 schemas against matching and invalid inputs", () =>
    Effect.gen(function* () {
      const schema = yield* JsonSchema.fromJson(
        JSON.stringify({
          $schema: "http://json-schema.org/draft-07/schema#",
          type: "object",
          required: ["name"],
          properties: {
            name: { type: "string", minLength: 1 },
            count: { type: "integer", minimum: 0 },
          },
        }),
      );
      const decode = Schema.decodeUnknownOption(schema);
      expect(Option.isSome(decode({ name: "universe", count: 3 }))).toBe(true);
      expect(Option.isNone(decode({ name: "", count: 3 }))).toBe(true);
      expect(Option.isNone(decode({ name: "universe", count: -1 }))).toBe(true);
    }),
  );

  Testing.effect(
    "faithfully enforces not, if/then/else, oneOf XOR, patternProperties, and internal $ref",
    () =>
      Effect.gen(function* () {
        const schema = yield* JsonSchema.fromJson(`{
          "$schema": "http://json-schema.org/draft-07/schema#",
          "definitions": {
            "nonEmpty": { "type": "string", "minLength": 1 }
          },
          "type": "object",
          "properties": {
            "external": { "$ref": "other.json" },
            "constrained": {
              "allOf": [{ "$ref": "#/definitions/nonEmpty" }, { "not": { "const": "forbidden" } }]
            },
            "mode": { "type": "string" },
            "port": { "type": "integer" },
            "exclusive": {
              "oneOf": [
                { "type": "integer", "multipleOf": 3 },
                { "type": "integer", "multipleOf": 5 }
              ]
            },
            "exports": {
              "type": "object",
              "properties": { ".": { "type": "string" } },
              "patternProperties": { "^\\\\./.+": { "type": "string" } },
              "additionalProperties": false
            }
          },
          "if": { "properties": { "mode": { "const": "server" } }, "required": ["mode"] },
          "then": { "required": ["port"] }
        }`);
        const decode = Schema.decodeUnknownOption(schema);
        expect(
          Option.isSome(
            decode({
              external: { any: true },
              constrained: "ok",
              mode: "server",
              port: 8080,
              exclusive: 9,
              exports: { ".": "./index.js", "./foo": "./foo.js" },
            }),
          ),
        ).toBe(true);
        // `not` rejects the forbidden literal
        expect(Option.isNone(decode({ constrained: "forbidden" }))).toBe(true);
        // `if`/`then` requires `port` when `mode === "server"`
        expect(Option.isNone(decode({ mode: "server" }))).toBe(true);
        // `oneOf` enforces XOR: 15 matches both multipleOf 3 and multipleOf 5
        expect(Option.isNone(decode({ exclusive: 15 }))).toBe(true);
        // `patternProperties` + `additionalProperties: false` rejects non-matching keys
        expect(Option.isNone(decode({ exports: { ".": "./index.js", bad: "./bad.js" } }))).toBe(
          true,
        );
      }),
  );

  Testing.effect("supports Draft 2020-12 dependentRequired and composes with Schema.decodeTo", () =>
    Effect.gen(function* () {
      const jsonSchema = yield* JsonSchema.fromJson(
        JSON.stringify({
          $schema: "https://json-schema.org/draft/2020-12/schema",
          type: "object",
          properties: {
            name: { type: "string" },
            token: { type: "string" },
            endpoint: { type: "string" },
          },
          required: ["name"],
          dependentRequired: { token: ["endpoint"] },
        }),
      );
      const Target = Schema.Struct({
        name: Schema.String,
        token: Schema.optionalKey(Schema.String),
      });
      const composed = jsonSchema.pipe(Schema.decodeTo(Target));
      const decode = Schema.decodeUnknownOption(composed);

      expect(decode({ name: "app", token: "abc", endpoint: "https://example.com" })).toEqual(
        Option.some({ name: "app", token: "abc" }),
      );
      expect(Option.isNone(decode({ name: "app", token: "abc" }))).toBe(true);
    }),
  );

  Testing.effect("fails with JsonSchemaError on malformed JSON", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(JsonSchema.fromJson("{not json"));
      expect(error._tag).toBe("JsonSchemaError");
    }),
  );

  Testing.effect("loads and validates a schema from disk with fromFile", () =>
    Effect.gen(function* () {
      const dir = yield* Testing.temporaryDirectory;
      const schemaFile = yield* Testing.writeFile(
        `${dir}/sample.schema.json`,
        JSON.stringify({
          $schema: "http://json-schema.org/draft-07/schema#",
          type: "object",
          required: ["id"],
          properties: { id: { type: "integer", minimum: 1 } },
        }),
      );
      const schema = yield* JsonSchema.fromFile(schemaFile);
      const decode = Schema.decodeUnknownOption(schema);
      expect(Option.isSome(decode({ id: 42 }))).toBe(true);
      expect(Option.isNone(decode({ id: 0 }))).toBe(true);
    }),
  );
});
