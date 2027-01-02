/**
 * Pure, fail-closed lowering from Effect's normalized `JsonSchema.Document<"draft-2020-12">`
 * into a {@link SchemaPlan}.
 *
 * Preserves integer and numeric/string/array bounds, typed `additionalProperties`,
 * tuple rest items, and bundled cross-document references. Any construct that
 * cannot be represented without weakening the schema returns a
 * {@link SchemaPlanError}.
 */
import type { DefinitionPlan, ExprPlan, SchemaPlan, SchemaPlanError } from "#SchemaPlan";
import type { LowerContext, LowerFn, SchemaNode } from "#SchemaNode";
import { Predicate, Result } from "effect";
import { asSchemaNode, childContext, fail } from "#SchemaNode";
import { buildRefMaps, lowerRef, withBaseUri } from "#SchemaRefs";
import { firstUnsupportedKeyword, unexpectedKeyword } from "#SchemaKeywords";
import { lowerLiteralSet, optionalAllOf, optionalUnion } from "#SchemaCombinators";
import type { JsonSchema as JsonSchemaModule } from "effect";
import { lowerTyped } from "#SchemaTypes";

const lowerRefNode = (
  obj: SchemaNode,
  ctx: LowerContext,
): Result.Result<ExprPlan, SchemaPlanError> | undefined => {
  const ref = obj["$ref"];
  if (ref === undefined) return undefined;
  if (!Predicate.isString(ref)) return fail(ctx.path, "$ref", "$ref must be a string");
  const unexpected = unexpectedKeyword(obj, new Set(["$ref"]));
  if (unexpected !== undefined)
    return fail(ctx.path, unexpected, `unsupported keyword "${unexpected}" alongside $ref`);
  return lowerRef(ref, ctx);
};

const lowerObjectNode = (
  obj: SchemaNode,
  ctx: LowerContext,
): Result.Result<ExprPlan, SchemaPlanError> => {
  const scopedCtx = { ...ctx, env: withBaseUri(obj, ctx.env) };
  const refResult = lowerRefNode(obj, scopedCtx);
  if (refResult !== undefined) return refResult;
  const literal = lowerLiteralSet(obj, scopedCtx);
  if (literal !== undefined) return literal;
  const union = optionalUnion(obj, scopedCtx);
  if (union !== undefined) return union;
  const allOf = optionalAllOf(obj, scopedCtx);
  if (allOf !== undefined) return allOf;
  return lowerTyped(obj, scopedCtx);
};

const lowerNode: LowerFn = (node, ctx) => {
  if (node === true) return Result.succeed({ kind: "unknown" });
  if (node === false) return Result.succeed({ kind: "never" });
  const obj = asSchemaNode(node);
  if (obj === undefined) return fail(ctx.path, "type", "schema must be a boolean or object");
  const unsupported = firstUnsupportedKeyword(obj);
  if (unsupported !== undefined)
    return fail(ctx.path, unsupported, `unsupported JSON Schema keyword "${unsupported}"`);
  return lowerObjectNode(obj, ctx);
};

const lowerDefinitions = (
  defKeys: readonly string[],
  doc: JsonSchemaModule.Document<"draft-2020-12">,
  rootCtx: LowerContext,
): Result.Result<readonly DefinitionPlan[], SchemaPlanError> =>
  Result.gen(function* () {
    const definitions: DefinitionPlan[] = [];
    for (const key of defKeys) {
      const name = rootCtx.env.refNames.get(key);
      const defNode = doc.definitions[key];
      if (name !== undefined && defNode !== undefined) {
        const definitionCtx = childContext(rootCtx, `$defs/${key}`);
        const expr = yield* lowerNode(defNode, definitionCtx);
        rootCtx.env.emitted.add(key);
        definitions.push({ name, expr });
      }
    }
    return definitions;
  });

/**
 * Lower an Effect `JsonSchema.Document<"draft-2020-12">` into a {@link SchemaPlan}.
 * @param doc - Normalized Draft 2020-12 JSON Schema document.
 * @param exportName - Root exported schema/type name.
 * @param headerComment - Optional leading file comment.
 * @returns Deterministic {@link SchemaPlan}, or a {@link SchemaPlanError} for unsupported constructs.
 */
export const lowerJSONSchemaDocument = (
  doc: JsonSchemaModule.Document<"draft-2020-12">,
  exportName: string,
  headerComment?: string,
): Result.Result<SchemaPlan, SchemaPlanError> => {
  const { defKeys, refAliases, refNames } = buildRefMaps(doc, exportName);
  const emitted = new Set<string>();
  const rawBaseUri = doc.schema["$id"];
  const baseUri = Predicate.isString(rawBaseUri) ? rawBaseUri : undefined;
  const env = { baseUri, emitted, refAliases, refNames };
  const rootCtx: LowerContext = { env, lower: lowerNode, path: "#" };
  return Result.gen(function* () {
    const definitions = yield* lowerDefinitions(defKeys, doc, rootCtx);
    const rootExpr = yield* lowerNode(doc.schema, rootCtx);
    return headerComment === undefined
      ? { exportName, definitions, rootExpr }
      : { headerComment, exportName, definitions, rootExpr };
  });
};
