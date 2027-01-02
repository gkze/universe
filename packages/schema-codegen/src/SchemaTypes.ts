/**
 * Lower JSON Schema `type` declarations into primitive, collection, or union
 * schema expressions with attached checks.
 */
import type { ExprPlan, SchemaPlanError } from "#SchemaPlan";
import type { LowerContext, SchemaNode } from "#SchemaNode";
import { Predicate, Result } from "effect";
import { attachChecks, buildNumberChecks, buildStringChecks } from "#SchemaChecks";
import { collapseUnion, fail } from "#SchemaNode";
import { lowerArraySchema, lowerObjectSchema } from "#SchemaCollections";

type TypeHandler = (obj: SchemaNode, ctx: LowerContext) => Result.Result<ExprPlan, SchemaPlanError>;

const constantHandler =
  (expr: ExprPlan): TypeHandler =>
  () =>
    Result.succeed(expr);

const stringHandler: TypeHandler = (obj, ctx) =>
  Result.map(buildStringChecks(obj, ctx.path), (checks) =>
    attachChecks({ kind: "string" }, checks),
  );

const numberHandler =
  (integer: boolean): TypeHandler =>
  (obj, ctx) =>
    Result.map(buildNumberChecks(obj, integer, ctx.path), (checks) =>
      attachChecks({ kind: "number" }, checks),
    );

const typeHandlers: Readonly<Record<string, TypeHandler>> = {
  array: lowerArraySchema,
  boolean: constantHandler({ kind: "boolean" }),
  integer: numberHandler(true),
  null: constantHandler({ kind: "null" }),
  number: numberHandler(false),
  object: lowerObjectSchema,
  string: stringHandler,
};

const lowerByType = (
  typeName: string,
  obj: SchemaNode,
  ctx: LowerContext,
): Result.Result<ExprPlan, SchemaPlanError> => {
  const handler = typeHandlers[typeName];
  return handler === undefined
    ? fail(ctx.path, "type", `unsupported JSON Schema type "${typeName}"`)
    : handler(obj, ctx);
};

const lowerTypeList = (
  rawType: unknown,
  obj: SchemaNode,
  ctx: LowerContext,
): Result.Result<ExprPlan, SchemaPlanError> => {
  if (!Array.isArray(rawType))
    return fail(ctx.path, "type", "type must be a string or array of strings");
  const typeNames: string[] = [];
  for (const item of rawType) {
    if (!Predicate.isString(item))
      return fail(ctx.path, "type", "type array entries must be strings");
    typeNames.push(item);
  }
  const members = Result.all(typeNames.map((name) => lowerByType(name, obj, ctx)));
  return Result.map(members, collapseUnion);
};

/**
 * Lower a schema node without combinators, resolving `type` declarations.
 * @param obj - Schema node.
 * @param ctx - Current lowering context.
 * @returns Primitive, collection, union, or unknown expression.
 */
export const lowerTyped = (
  obj: SchemaNode,
  ctx: LowerContext,
): Result.Result<ExprPlan, SchemaPlanError> =>
  Result.gen(function* () {
    const rawType = obj["type"];
    if (Predicate.isString(rawType)) return yield* lowerByType(rawType, obj, ctx);
    if (rawType !== undefined) return yield* lowerTypeList(rawType, obj, ctx);
    if (obj["properties"] !== undefined || obj["additionalProperties"] !== undefined)
      return yield* lowerObjectSchema(obj, ctx);
    if (obj["prefixItems"] !== undefined || obj["items"] !== undefined)
      return yield* lowerArraySchema(obj, ctx);
    return { kind: "unknown" };
  });
