/**
 * Pure unit tests for `@universe/schema-codegen` IR planning and identifier
 * sanitization (zero native/filesystem/network side effects).
 */
import { describe, expect, test } from "bun:test";
import { planFromJSONSchema, sanitizeIdentifier } from "#Plan";
import type { JsonSchema as JsonSchemaModule } from "effect";
import { Result } from "effect";
import type { SchemaPlan } from "#SchemaPlan";

const planFor = (
  schema: JsonSchemaModule.JsonSchema,
  exportName = "SampleConfig",
): SchemaPlan | undefined => {
  const result = planFromJSONSchema(schema, exportName);
  expect(Result.isSuccess(result)).toBe(true);
  return Result.isSuccess(result) ? result.success : undefined;
};

describe("schema-codegen pure planner", () => {
  test("sanitizes arbitrary $defs keys into valid PascalCase identifiers", () => {
    expect(sanitizeIdentifier("user-profile")).toBe("UserProfile");
    expect(sanitizeIdentifier("https://example.com/v1/foo.json")).toBe("HttpsExampleComV1FooJson");
    expect(sanitizeIdentifier("123-item")).toBe("Def123Item");
    expect(sanitizeIdentifier("---")).toBe("Def");
  });

  test("lowers Draft 2020-12 structs, optionals, arrays, unions, and literals into SchemaPlan", () => {
    const plan = planFor({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      properties: {
        mode: { enum: ["light", "dark"] },
        tags: { type: "array", items: { type: "string" } },
        retries: { type: "number" },
      },
      required: ["mode"],
      additionalProperties: false,
    });

    expect(plan?.exportName).toBe("SampleConfig");
    expect(plan?.rootExpr.kind).toBe("struct");
    if (plan?.rootExpr.kind === "struct") {
      const modeField = plan.rootExpr.fields.find((field) => field.key === "mode");
      const tagsField = plan.rootExpr.fields.find((field) => field.key === "tags");
      expect(modeField?.optional).toBe(false);
      expect(tagsField?.optional).toBe(true);
      expect(tagsField?.schema).toEqual({ kind: "array", item: { kind: "string" } });
      expect(plan.rootExpr.rest).toBeUndefined();
    }
  });

  test("lowers integer, numeric, and string bounds into Schema checks", () => {
    const integerPlan = planFor(
      { type: "integer", minimum: 1, maximum: 10, multipleOf: 2 },
      "Count",
    );
    expect(integerPlan?.rootExpr).toEqual({
      kind: "pipe",
      target: { kind: "number" },
      checks: [
        { kind: "int" },
        { kind: "greaterThanOrEqualTo", value: 1 },
        { kind: "lessThanOrEqualTo", value: 10 },
        { kind: "multipleOf", divisor: 2 },
      ],
    });

    const stringPlan = planFor(
      { type: "string", minLength: 1, maxLength: 8, pattern: "^[a-z]+$" },
      "Slug",
    );
    expect(stringPlan?.rootExpr).toEqual({
      kind: "pipe",
      target: { kind: "string" },
      checks: [
        { kind: "minLength", min: 1 },
        { kind: "maxLength", max: 8 },
        { kind: "pattern", pattern: "^[a-z]+$" },
      ],
    });

    const exclusivePlan = planFor(
      { type: "number", exclusiveMinimum: 0, exclusiveMaximum: 5 },
      "Bounded",
    );
    expect(exclusivePlan?.rootExpr).toEqual({
      kind: "pipe",
      target: { kind: "number" },
      checks: [
        { kind: "greaterThan", value: 0 },
        { kind: "lessThan", value: 5 },
      ],
    });
  });

  test("preserves typed additionalProperties alongside named properties", () => {
    const plan = planFor({
      type: "object",
      properties: { name: { type: "string" } },
      required: ["name"],
      additionalProperties: { type: "number" },
    });

    expect(plan?.rootExpr.kind).toBe("struct");
    if (plan?.rootExpr.kind === "struct") {
      expect(plan.rootExpr.fields).toEqual([
        { key: "name", schema: { kind: "string" }, optional: false },
      ]);
      expect(plan.rootExpr.rest).toEqual({ kind: "number" });
    }
  });

  test("preserves tuple rest items alongside prefixItems", () => {
    const plan = planFor({
      type: "array",
      prefixItems: [{ type: "string" }, { type: "boolean" }],
      items: { type: "integer" },
    });

    expect(plan?.rootExpr).toEqual({
      kind: "tuple",
      elements: [{ kind: "string" }, { kind: "boolean" }],
      rest: {
        kind: "pipe",
        target: { kind: "number" },
        checks: [{ kind: "int" }],
      },
    });
  });

  test("seeds Schema and RegExp so $defs names never collide with imports", () => {
    const plan = planFor(
      {
        $defs: {
          schema: { type: "string" },
          Schema: { type: "number" },
          RegExp: { type: "boolean" },
        },
        type: "object",
        properties: {
          lower: { $ref: "#/$defs/schema" },
          upper: { $ref: "#/$defs/Schema" },
          regex: { $ref: "#/$defs/RegExp" },
        },
        required: ["lower", "upper", "regex"],
        additionalProperties: false,
      },
      "Root",
    );

    expect(plan).toBeDefined();
    if (plan === undefined) return;
    expect(plan.definitions.map((definition) => definition.name)).toEqual([
      "RegExp2",
      "Schema2",
      "Schema3",
    ]);
    expect(plan.rootExpr.kind).toBe("struct");
    if (plan.rootExpr.kind === "struct")
      expect(plan.rootExpr.fields.map((field) => field.schema)).toEqual([
        { kind: "ref", name: "Schema3" },
        { kind: "ref", name: "Schema2" },
        { kind: "ref", name: "RegExp2" },
      ]);
  });

  test("resolves bundled cross-document references by $id", () => {
    const leafURI = "https://example.test/leaf.schema.json";
    const plan = planFor({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      $id: "https://example.test/root.schema.json",
      type: "object",
      properties: { leaf: { $ref: leafURI } },
      required: ["leaf"],
      additionalProperties: false,
      $defs: {
        [leafURI]: {
          $id: leafURI,
          type: "string",
          minLength: 1,
        },
      },
    });

    expect(plan).toBeDefined();
    if (plan === undefined) return;
    expect(plan.definitions).toEqual([
      {
        name: "HttpsExampleTestLeafSchemaJson",
        expr: {
          kind: "pipe",
          target: { kind: "string" },
          checks: [{ kind: "minLength", min: 1 }],
        },
      },
    ]);
    expect(plan.rootExpr).toEqual({
      kind: "struct",
      fields: [
        {
          key: "leaf",
          schema: { kind: "ref", name: "HttpsExampleTestLeafSchemaJson" },
          optional: false,
        },
      ],
    });
  });

  test("merges inline object allOf members with sibling properties and required", () => {
    const plan = planFor({
      allOf: [
        {
          type: "object",
          properties: { alpha: { type: "string" } },
          required: ["alpha"],
        },
      ],
      type: "object",
      properties: { beta: { type: "integer" } },
      required: ["beta"],
      additionalProperties: { type: "boolean" },
    });

    expect(plan?.rootExpr).toEqual({
      kind: "struct",
      fields: [
        { key: "alpha", schema: { kind: "string" }, optional: false },
        {
          key: "beta",
          schema: {
            kind: "pipe",
            target: { kind: "number" },
            checks: [{ kind: "int" }],
          },
          optional: false,
        },
      ],
      rest: { kind: "boolean" },
    });
  });

  test("fails closed on unsupported constructs instead of degrading to unknown", () => {
    const unsupportedSchema = {
      type: "object",
      properties: { alpha: { type: "string" } },
      not: { required: ["alpha"] },
    };
    const unsupportedResult = planFromJSONSchema(unsupportedSchema, "Unsupported");
    expect(Result.isFailure(unsupportedResult)).toBe(true);
    if (Result.isFailure(unsupportedResult)) {
      expect(unsupportedResult.failure._tag).toBe("SchemaPlanError");
      expect(unsupportedResult.failure.keyword).toBe("not");
    }

    const mergeResult = planFromJSONSchema(
      {
        $defs: { Base: { type: "object", properties: { alpha: { type: "string" } } } },
        allOf: [
          { $ref: "#/$defs/Base" },
          { type: "object", properties: { beta: { type: "string" } } },
        ],
      },
      "Unmergeable",
    );
    expect(Result.isFailure(mergeResult)).toBe(true);
    if (Result.isFailure(mergeResult)) expect(mergeResult.failure.keyword).toBe("$ref");

    const unionSiblingResult = planFromJSONSchema(
      {
        anyOf: [{ type: "string" }, { type: "number" }],
        properties: { alpha: { type: "string" } },
      },
      "UnionWithProperties",
    );
    expect(Result.isFailure(unionSiblingResult)).toBe(true);
    if (Result.isFailure(unionSiblingResult))
      expect(unionSiblingResult.failure.keyword).toBe("properties");

    const missingRefResult = planFromJSONSchema({ $ref: "#/$defs/Missing" }, "MissingRef");
    expect(Result.isFailure(missingRefResult)).toBe(true);
    if (Result.isFailure(missingRefResult)) expect(missingRefResult.failure.keyword).toBe("$ref");

    const propertyNamesResult = planFromJSONSchema(
      { type: "object", propertyNames: { pattern: "^[a-z]+$" } },
      "PropertyNames",
    );
    expect(Result.isFailure(propertyNamesResult)).toBe(true);
    if (Result.isFailure(propertyNamesResult))
      expect(propertyNamesResult.failure.keyword).toBe("propertyNames");
  });
});
