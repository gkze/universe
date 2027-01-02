/**
 * Lower JSON Schema literals, `anyOf`/`oneOf`, and inline-object `allOf`
 * combinations without silently weakening unsupported constructs.
 */
import type { CheckPlan, ExprPlan, SchemaPlanError } from "#SchemaPlan";
import type { LowerContext, SchemaNode } from "#SchemaNode";
import { Predicate, Result } from "effect";
import {
  annotationKeywords,
  firstUnsupportedKeyword,
  objectMemberKeywords,
  unexpectedKeyword,
} from "#SchemaKeywords";
import { appendChecks, tryNotRequiredCheck } from "#SchemaChecks";
import { asSchemaNode, childContext, collapseUnion, fail } from "#SchemaNode";
import {
  buildMergedObject,
  mergeAdditional,
  mergeProperties,
  mergeRequired,
  rejectClosedMerge,
} from "#SchemaAllOfMerge";
import type { AllOfObject } from "#SchemaAllOfMerge";

const lowerLiteral = (
  value: unknown,
  path: string,
  keyword: string,
): Result.Result<ExprPlan, SchemaPlanError> => {
  if (value === null) return Result.succeed({ kind: "null" });
  if (Predicate.isString(value)) return Result.succeed({ kind: "literalString", value });
  if (Predicate.isNumber(value)) return Result.succeed({ kind: "literalNumber", value });
  if (Predicate.isBoolean(value)) return Result.succeed({ kind: "literalBoolean", value });
  return fail(path, keyword, `${keyword} values of this type are unsupported`);
};

const lowerEnum = (enumItems: unknown, path: string): Result.Result<ExprPlan, SchemaPlanError> =>
  Array.isArray(enumItems)
    ? Result.map(
        Result.all(enumItems.map((item) => lowerLiteral(item, path, "enum"))),
        collapseUnion,
      )
    : fail(path, "enum", "enum must be an array");

/**
 * Lower `const` or `enum` nodes, ignoring only compatible `type` siblings.
 * @param obj - Schema node that may carry `const` or `enum`.
 * @param ctx - Current lowering context.
 * @returns Literal expression, or `undefined` when neither keyword is present.
 */
export const lowerLiteralSet = (
  obj: SchemaNode,
  ctx: LowerContext,
): Result.Result<ExprPlan, SchemaPlanError> | undefined => {
  const hasConst = obj["const"] !== undefined;
  const enumItems = obj["enum"];
  if (!hasConst && enumItems === undefined) return undefined;
  if (hasConst && enumItems !== undefined)
    return fail(ctx.path, "enum", "cannot combine const and enum");
  const unexpected = unexpectedKeyword(obj, new Set(["const", "enum", "type"]));
  if (unexpected !== undefined)
    return fail(ctx.path, unexpected, `unsupported keyword "${unexpected}" alongside a literal`);
  return hasConst ? lowerLiteral(obj["const"], ctx.path, "const") : lowerEnum(enumItems, ctx.path);
};

const lowerUnionMembers = (
  items: readonly unknown[],
  keyword: string,
  ctx: LowerContext,
): Result.Result<ExprPlan, SchemaPlanError> =>
  Result.map(
    Result.all(
      items.map((item, index) => {
        const memberCtx = childContext(ctx, `${keyword}/${String(index)}`);
        return memberCtx.lower(item, memberCtx);
      }),
    ),
    collapseUnion,
  );

/**
 * Lower `anyOf` or `oneOf` nodes without validation siblings.
 * @param obj - Schema node that may carry `anyOf` or `oneOf`.
 * @param ctx - Current lowering context.
 * @returns Union expression, or `undefined` when neither keyword is present.
 */
export const optionalUnion = (
  obj: SchemaNode,
  ctx: LowerContext,
): Result.Result<ExprPlan, SchemaPlanError> | undefined => {
  const { anyOf, oneOf } = obj;
  if (anyOf === undefined && oneOf === undefined) return undefined;
  if (anyOf !== undefined && oneOf !== undefined)
    return fail(ctx.path, "anyOf", "cannot combine anyOf and oneOf");
  const keyword: "anyOf" | "oneOf" = Object.hasOwn(obj, "anyOf") ? "anyOf" : "oneOf";
  const items = obj[keyword];
  if (!Array.isArray(items)) return fail(ctx.path, keyword, `${keyword} must be an array`);
  const unexpected = unexpectedKeyword(obj, new Set([keyword]));
  return unexpected === undefined
    ? lowerUnionMembers(items, keyword, ctx)
    : fail(ctx.path, unexpected, `unsupported keyword "${unexpected}" alongside ${keyword}`);
};

const allOfSibling = (obj: SchemaNode): SchemaNode | undefined => {
  const keys = Object.keys(obj).filter(
    (key) => key !== "allOf" && !annotationKeywords.has(key) && obj[key] !== undefined,
  );
  if (keys.length === 0) return undefined;
  const sibling: Record<string, unknown> = {};
  for (const key of keys) sibling[key] = obj[key];
  return sibling;
};

type AllOfMember =
  | { readonly kind: "skip" }
  | { readonly kind: "never" }
  | { readonly kind: "object"; readonly value: AllOfObject }
  | { readonly kind: "check"; readonly value: CheckPlan };

const validateObjectMember = (
  node: SchemaNode,
  path: string,
): Result.Result<AllOfMember, SchemaPlanError> => {
  const rawType = node["type"];
  if (rawType !== undefined && rawType !== "object")
    return fail(path, "type", "can only merge object allOf members");
  const { properties } = node;
  if (properties !== undefined && !Predicate.isObject(properties))
    return fail(path, "properties", "properties must be an object");
  const additional = node["additionalProperties"];
  if (
    additional !== undefined &&
    !Predicate.isBoolean(additional) &&
    !Predicate.isObject(additional)
  )
    return fail(
      path,
      "additionalProperties",
      "additionalProperties must be a boolean or schema object",
    );
  return Result.succeed({ kind: "object", value: { node, path } });
};

const classifyObjectNode = (
  node: SchemaNode,
  path: string,
): Result.Result<AllOfMember, SchemaPlanError> => {
  const notRequired = tryNotRequiredCheck(node, path);
  if (notRequired !== undefined)
    return Result.map(notRequired, (value) => ({ kind: "check", value }));
  const unsupported = firstUnsupportedKeyword(node);
  if (unsupported !== undefined)
    return fail(path, unsupported, `unsupported JSON Schema keyword "${unsupported}"`);
  const unexpected = unexpectedKeyword(node, objectMemberKeywords);
  if (unexpected !== undefined)
    return fail(path, unexpected, `cannot merge allOf member with keyword "${unexpected}"`);
  return validateObjectMember(node, path);
};

const classifyAllOfMember = (
  member: unknown,
  path: string,
): Result.Result<AllOfMember, SchemaPlanError> => {
  if (member === true) return Result.succeed({ kind: "skip" });
  if (member === false) return Result.succeed({ kind: "never" });
  const node = asSchemaNode(member);
  return node === undefined
    ? fail(path, "allOf", "allOf members must be schema objects")
    : classifyObjectNode(node, path);
};

const collectAllOfMembers = (
  members: readonly unknown[],
  ctx: LowerContext,
): Result.Result<
  { readonly objects: readonly AllOfObject[]; readonly checks: readonly CheckPlan[] },
  SchemaPlanError
> =>
  Result.gen(function* () {
    const objects: AllOfObject[] = [];
    const checks: CheckPlan[] = [];
    for (const [index, member] of members.entries()) {
      const memberPath = `${ctx.path}/allOf/${String(index)}`;
      const classified = yield* classifyAllOfMember(member, memberPath);
      if (classified.kind === "never")
        return yield* fail(memberPath, "allOf", "allOf includes false");
      if (classified.kind === "object") objects.push(classified.value);
      else if (classified.kind === "check") checks.push(classified.value);
    }
    yield* rejectClosedMerge(objects);
    return { objects, checks };
  });

const lowerMergedObjects = (
  objects: readonly AllOfObject[],
  ctx: LowerContext,
): Result.Result<ExprPlan, SchemaPlanError> =>
  Result.gen(function* () {
    const [single] = objects;
    if (objects.length === 1 && single !== undefined)
      return yield* ctx.lower(single.node, { ...ctx, path: single.path });
    const required = yield* mergeRequired(objects);
    return yield* ctx.lower(
      buildMergedObject(mergeProperties(objects), required, mergeAdditional(objects)),
      ctx,
    );
  });

const mergeAllOfMembers = (
  members: readonly unknown[],
  ctx: LowerContext,
): Result.Result<ExprPlan, SchemaPlanError> =>
  Result.gen(function* () {
    const { objects, checks } = yield* collectAllOfMembers(members, ctx);
    if (objects.length === 0)
      return checks.length === 0
        ? { kind: "unknown" }
        : yield* fail(ctx.path, "not", "not.required check requires an object schema");
    return appendChecks(yield* lowerMergedObjects(objects, ctx), checks);
  });

const lowerAllOfList = (
  rawAllOf: readonly unknown[],
  sibling: SchemaNode | undefined,
  ctx: LowerContext,
): Result.Result<ExprPlan, SchemaPlanError> => {
  if (rawAllOf.length === 0)
    return sibling === undefined ? Result.succeed({ kind: "unknown" }) : ctx.lower(sibling, ctx);
  if (rawAllOf.length === 1 && sibling === undefined) {
    const [firstMember] = rawAllOf;
    if (firstMember === undefined) return Result.succeed({ kind: "unknown" });
    const memberCtx = childContext(ctx, "allOf/0");
    return memberCtx.lower(firstMember, memberCtx);
  }
  const members = sibling === undefined ? rawAllOf : [...rawAllOf, sibling];
  return mergeAllOfMembers(members, ctx);
};

/**
 * Lower `allOf`, merging it with sibling object constraints when possible.
 * @param obj - Schema node that may carry `allOf`.
 * @param ctx - Current lowering context.
 * @returns Combined expression, or `undefined` when `allOf` is absent.
 */
export const optionalAllOf = (
  obj: SchemaNode,
  ctx: LowerContext,
): Result.Result<ExprPlan, SchemaPlanError> | undefined => {
  const rawAllOf = obj["allOf"];
  if (rawAllOf === undefined) return undefined;
  if (!Array.isArray(rawAllOf)) return fail(ctx.path, "allOf", "allOf must be an array");
  return lowerAllOfList(rawAllOf, allOfSibling(obj), ctx);
};
