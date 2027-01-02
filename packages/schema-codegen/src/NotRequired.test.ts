/**
 * Unit tests for `allOf` `not.required` mutual-exclusion checks in `@universe/schema-codegen`.
 */
import { describe, expect, test } from "bun:test";
import { Result } from "effect";
import { planFromJSONSchema } from "#Plan";

describe("schema-codegen allOf not.required", () => {
  test("lowers mutual-exclusion checks alongside a closed object schema", () => {
    const result = planFromJSONSchema(
      {
        type: "object",
        additionalProperties: false,
        properties: {
          exclude: { type: "array", items: { type: "string" } },
          filters: { type: "object", additionalProperties: { type: "string" } },
        },
        allOf: [{ not: { required: ["exclude", "filters"] } }],
      },
      "Policy",
    );

    expect(Result.isSuccess(result)).toBe(true);
    if (Result.isSuccess(result))
      expect(result.success.rootExpr).toEqual({
        kind: "pipe",
        target: {
          kind: "struct",
          fields: [
            {
              key: "exclude",
              schema: { kind: "array", item: { kind: "string" } },
              optional: true,
            },
            {
              key: "filters",
              schema: { kind: "record", key: { kind: "string" }, value: { kind: "string" } },
              optional: true,
            },
          ],
        },
        checks: [{ kind: "notRequired", keys: ["exclude", "filters"] }],
      });
  });
});
