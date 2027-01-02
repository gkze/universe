/**
 * Lower JSON Schema object and array nodes, preserving typed
 * `additionalProperties` and tuple rest (`prefixItems` + `items`).
 */
import type { ExprPlan, SchemaPlanError, StructFieldPlan } from "#SchemaPlan";
import type { LowerContext, SchemaNode } from "#SchemaNode";
import { Option, Predicate, Result } from "effect";
import { asSchemaNode, childContext, fail, requiredKeys } from "#SchemaNode";
import { attachChecks, buildArrayChecks } from "#SchemaChecks";

type AdditionalPlan =
  | { readonly kind: "disallowed" }
  | { readonly kind: "unknown" }
  | { readonly kind: "schema"; readonly schema: ExprPlan };

const readProperties = (
  obj: SchemaNode,
  path: string,
): Result.Result<SchemaNode, SchemaPlanError> => {
  const raw = obj["properties"];
  if (raw === undefined) return Result.succeed({});
  const properties = asSchemaNode(raw);
  return properties === undefined
    ? fail(path, "properties", "properties must be an object")
    : Result.succeed(properties);
};

type FieldInput = {
  readonly key: string;
  readonly required: boolean;
  readonly schema: unknown;
};

const lowerField = (
  input: FieldInput,
  ctx: LowerContext,
): Result.Result<StructFieldPlan, SchemaPlanError> => {
  const fieldCtx = childContext(ctx, `properties/${input.key}`);
  return Result.map(fieldCtx.lower(input.schema, fieldCtx), (schema) => ({
    key: input.key,
    schema,
    optional: !input.required,
  }));
};

const lowerFields = (
  properties: SchemaNode,
  required: ReadonlySet<string>,
  ctx: LowerContext,
): Result.Result<readonly StructFieldPlan[], SchemaPlanError> =>
  Result.all(
    Object.entries(properties).map(([key, schema]) =>
      lowerField({ key, required: required.has(key), schema }, ctx),
    ),
  );

const lowerAdditional = (
  obj: SchemaNode,
  ctx: LowerContext,
): Result.Result<AdditionalPlan, SchemaPlanError> => {
  const additional = obj["additionalProperties"];
  if (additional === undefined || additional === true) return Result.succeed({ kind: "unknown" });
  if (additional === false) return Result.succeed({ kind: "disallowed" });
  if (!Predicate.isObject(additional))
    return fail(
      ctx.path,
      "additionalProperties",
      "additionalProperties must be a boolean or schema object",
    );
  const additionalCtx = childContext(ctx, "additionalProperties");
  return Result.map(additionalCtx.lower(additional, additionalCtx), (schema) => ({
    kind: "schema",
    schema,
  }));
};

const buildRecordOrEmptyStruct = (
  fields: readonly StructFieldPlan[],
  additional: AdditionalPlan,
): ExprPlan => {
  if (additional.kind === "disallowed") return { kind: "struct", fields };
  if (additional.kind === "schema")
    return { kind: "record", key: { kind: "string" }, value: additional.schema };
  return { kind: "record", key: { kind: "string" }, value: { kind: "unknown" } };
};

const buildObjectExpr = (
  fields: readonly StructFieldPlan[],
  additional: AdditionalPlan,
): ExprPlan => {
  if (fields.length === 0) return buildRecordOrEmptyStruct(fields, additional);
  if (additional.kind === "disallowed") return { kind: "struct", fields };
  if (additional.kind === "schema") return { kind: "struct", fields, rest: additional.schema };
  return { kind: "struct", fields, rest: { kind: "unknown" } };
};

/**
 * Lower an object schema, preserving named fields and typed additional properties.
 * @param obj - Object schema node.
 * @param ctx - Current lowering context.
 * @returns Struct or record expression.
 */
export const lowerObjectSchema = (
  obj: SchemaNode,
  ctx: LowerContext,
): Result.Result<ExprPlan, SchemaPlanError> =>
  Result.gen(function* () {
    const properties = yield* readProperties(obj, ctx.path);
    const required = yield* requiredKeys(obj, ctx.path);
    const fields = yield* lowerFields(properties, required, ctx);
    const additional = yield* lowerAdditional(obj, ctx);
    return buildObjectExpr(fields, additional);
  });

const lowerTupleElements = (
  prefix: readonly unknown[],
  ctx: LowerContext,
): Result.Result<readonly ExprPlan[], SchemaPlanError> =>
  Result.all(
    prefix.map((element, index) => {
      const elementCtx = childContext(ctx, `prefixItems/${String(index)}`);
      return elementCtx.lower(element, elementCtx);
    }),
  );

const tupleRest = (
  items: unknown,
  ctx: LowerContext,
): Result.Result<Option.Option<ExprPlan>, SchemaPlanError> => {
  if (items === undefined || items === false) return Result.succeed(Option.none<ExprPlan>());
  if (items === true) return Result.succeed(Option.some({ kind: "unknown" }));
  if (!Predicate.isObject(items))
    return fail(ctx.path, "items", "items must be a boolean or schema object");
  const itemCtx = childContext(ctx, "items");
  return Result.map(itemCtx.lower(items, itemCtx), (rest) => Option.some(rest));
};

const lowerTuple = (
  obj: SchemaNode,
  ctx: LowerContext,
): Result.Result<Option.Option<ExprPlan>, SchemaPlanError> =>
  Result.gen(function* () {
    const prefix = obj["prefixItems"];
    if (prefix === undefined) return Option.none<ExprPlan>();
    if (!Array.isArray(prefix))
      return yield* fail(ctx.path, "prefixItems", "prefixItems must be an array");
    if (prefix.length === 0) return Option.none<ExprPlan>();
    const elements = yield* lowerTupleElements(prefix, ctx);
    const rest = yield* tupleRest(obj["items"], ctx);
    return Option.some(
      Option.isSome(rest)
        ? { kind: "tuple", elements, rest: rest.value }
        : { kind: "tuple", elements },
    );
  });

const lowerArrayItems = (
  obj: SchemaNode,
  ctx: LowerContext,
): Result.Result<ExprPlan, SchemaPlanError> => {
  const { items } = obj;
  if (items === undefined || items === true)
    return Result.succeed({ kind: "array", item: { kind: "unknown" } });
  if (items === false) return Result.succeed({ kind: "array", item: { kind: "never" } });
  if (!Predicate.isObject(items))
    return fail(ctx.path, "items", "items must be a boolean or schema object");
  const itemCtx = childContext(ctx, "items");
  return Result.map(itemCtx.lower(items, itemCtx), (item) => ({ kind: "array", item }));
};

/**
 * Lower an array or tuple schema, preserving `prefixItems` rest items.
 * @param obj - Array or tuple schema node.
 * @param ctx - Current lowering context.
 * @returns Array or tuple expression with length checks.
 */
export const lowerArraySchema = (
  obj: SchemaNode,
  ctx: LowerContext,
): Result.Result<ExprPlan, SchemaPlanError> =>
  Result.gen(function* () {
    const checks = yield* buildArrayChecks(obj, ctx.path);
    const tuple = yield* lowerTuple(obj, ctx);
    if (Option.isSome(tuple)) return attachChecks(tuple.value, checks);
    const array = yield* lowerArrayItems(obj, ctx);
    return attachChecks(array, checks);
  });
