/**
 * Pure, fail-closed JSON Schema planning from Draft 4/6/7/2020-12 and OpenAPI
 * schemas into a serializable {@link SchemaPlan} for the Oxc AST emitter.
 *
 * The pipeline normalizes input through Effect's `JsonSchema` module, then
 * lowers the resulting Draft 2020-12 document with {@link lowerJSONSchemaDocument}.
 */
import type { JsonSchema as JsonSchemaModule, Result } from "effect";
import type { SchemaPlan, SchemaPlanError } from "#SchemaPlan";
import { JsonSchema } from "effect";
import { lowerJSONSchemaDocument } from "#JsonSchemaLower";

export { SchemaPlanError, sanitizeIdentifier } from "#SchemaPlan";
export type { CheckPlan, DefinitionPlan, ExprPlan, SchemaPlan, StructFieldPlan } from "#SchemaPlan";

const toDraft202012Document = (
  rawSchema: JsonSchemaModule.JsonSchema,
): JsonSchemaModule.Document<"draft-2020-12"> => {
  const dialect = typeof rawSchema["$schema"] === "string" ? rawSchema["$schema"] : "";
  if (dialect.includes("draft-07") || dialect.includes("draft-06") || dialect.includes("draft-04"))
    return JsonSchema.fromSchemaDraft07(rawSchema);
  if (dialect.includes("oas/3.0")) return JsonSchema.fromSchemaOpenApi3_0(rawSchema);
  if (dialect.includes("oas/3.1") || dialect.includes("oas/3.2"))
    return JsonSchema.fromSchemaOpenApi3_1(rawSchema);
  return JsonSchema.fromSchemaDraft2020_12(rawSchema);
};

/**
 * Convert a JSON Schema object (Draft 4/6/7, 2020-12, or OpenAPI 3.0/3.1) into
 * a {@link SchemaPlan} through Effect's `JsonSchema` normalization.
 * @param rawSchema - Bundled JSON Schema object.
 * @param exportName - Root exported schema/type name.
 * @param headerComment - Optional leading file comment.
 * @returns Deterministic {@link SchemaPlan}, or a {@link SchemaPlanError} when an unsupported construct cannot be lowered without weakening it.
 */
export const planFromJSONSchema = (
  rawSchema: JsonSchemaModule.JsonSchema,
  exportName: string,
  headerComment?: string,
): Result.Result<SchemaPlan, SchemaPlanError> =>
  lowerJSONSchemaDocument(toDraft202012Document(rawSchema), exportName, headerComment);
