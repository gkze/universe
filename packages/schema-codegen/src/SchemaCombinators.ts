/**
 * Lower JSON Schema literals, `anyOf`/`oneOf`, and inline-object `allOf`
 * combinations without silently weakening unsupported constructs.
 */
import type { ExprPlan, SchemaPlanError } from "#SchemaPlan";
import type { LowerContext, SchemaNode } from "#SchemaNode";
import { Predicate, Result } from "effect";
import {
  annotationKeywords,
  firstUnsupportedKeyword,
  objectMemberKeywords,
  unexpectedKeyword,
} from "#SchemaKeywords";
import { asSchemaNode, childContext, collapseUnion, fail } from "#SchemaNode";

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

const lowerEnum = (enumItems: unknown, path: string): Result.Result<ExprPlan, SchemaPlanError> => {
  if (!Array.isArray(enumItems)) return fail(path, "enum", "enum must be an array");
  const literals = Result.all(enumItems.map((item) => lowerLiteral(item, path, "enum")));
  return Result.map(literals, collapseUnion);
};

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
): Result.Result<ExprPlan, SchemaPlanError> => {
  const memberResults = items.map((item, index) => {
    const memberCtx = childContext(ctx, `${keyword}/${String(index)}`);
    return memberCtx.lower(item, memberCtx);
  });
  return Result.map(Result.all(memberResults), collapseUnion);
};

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
  const { anyOf } = obj;
  const { oneOf } = obj;
  if (anyOf === undefined && oneOf === undefined) return undefined;
  if (anyOf !== undefined && oneOf !== undefined)
    return fail(ctx.path, "anyOf", "cannot combine anyOf and oneOf");
  const keyword: "anyOf" | "oneOf" = Object.hasOwn(obj, "anyOf") ? "anyOf" : "oneOf";
  const items = obj[keyword];
  if (!Array.isArray(items)) return fail(ctx.path, keyword, `${keyword} must be an array`);
  const unexpected = unexpectedKeyword(obj, new Set([keyword]));
  if (unexpected !== undefined)
    return fail(ctx.path, unexpected, `unsupported keyword "${unexpected}" alongside ${keyword}`);
  return lowerUnionMembers(items, keyword, ctx);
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

type AllOfObject = {
  readonly node: SchemaNode;
  readonly path: string;
};

type AllOfMember =
  | { readonly kind: "skip" }
  | { readonly kind: "never" }
  | { readonly kind: "object"; readonly value: AllOfObject };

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
  if (additional === false)
    return fail(
      path,
      "additionalProperties",
      "cannot merge allOf members that use additionalProperties: false",
    );
  return Result.succeed({ kind: "object", value: { node, path } });
};

const classifyAllOfMember = (
  member: unknown,
  path: string,
): Result.Result<AllOfMember, SchemaPlanError> => {
  if (member === true) return Result.succeed({ kind: "skip" });
  if (member === false) return Result.succeed({ kind: "never" });
  const node = asSchemaNode(member);
  if (node === undefined) return fail(path, "allOf", "allOf members must be schema objects");
  const unsupported = firstUnsupportedKeyword(node);
  if (unsupported !== undefined)
    return fail(path, unsupported, `unsupported JSON Schema keyword "${unsupported}"`);
  const unexpected = unexpectedKeyword(node, objectMemberKeywords);
  if (unexpected !== undefined)
    return fail(path, unexpected, `cannot merge allOf member with keyword "${unexpected}"`);
  return validateObjectMember(node, path);
};

const collectAllOfObjects = (
  members: readonly unknown[],
  ctx: LowerContext,
): Result.Result<readonly AllOfObject[], SchemaPlanError> =>
  Result.gen(function* () {
    const objects: AllOfObject[] = [];
    for (const [index, member] of members.entries()) {
      const memberPath = `${ctx.path}/allOf/${String(index)}`;
      const classified = yield* classifyAllOfMember(member, memberPath);
      if (classified.kind === "never")
        return yield* fail(memberPath, "allOf", "allOf includes false");
      if (classified.kind === "object") objects.push(classified.value);
    }
    return objects;
  });

const mergeProperties = (members: readonly AllOfObject[]): Record<string, unknown> => {
  const merged: Record<string, unknown> = {};
  for (const member of members) {
    const properties = asSchemaNode(member.node["properties"]) ?? {};
    for (const [key, value] of Object.entries(properties)) {
      const existing = merged[key];
      merged[key] = existing === undefined ? value : { allOf: [existing, value] };
    }
  }
  return merged;
};

const mergeRequired = (
  members: readonly AllOfObject[],
): Result.Result<ReadonlySet<string>, SchemaPlanError> => {
  const required = new Set<string>();
  for (const member of members) {
    const raw = member.node["required"];
    if (raw !== undefined) {
      if (!Array.isArray(raw))
        return fail(member.path, "required", "required must be an array of strings");
      for (const item of raw) {
        if (!Predicate.isString(item))
          return fail(member.path, "required", "required entries must be strings");
        required.add(item);
      }
    }
  }
  return Result.succeed(required);
};

const mergeAdditional = (members: readonly AllOfObject[]): readonly unknown[] => {
  const schemas: unknown[] = [];
  for (const member of members) {
    const additional = member.node["additionalProperties"];
    if (Predicate.isObject(additional)) schemas.push(additional);
  }
  return schemas;
};

const buildMergedObject = (
  properties: Record<string, unknown>,
  required: ReadonlySet<string>,
  additionalSchemas: readonly unknown[],
): Record<string, unknown> => {
  const merged: Record<string, unknown> = { type: "object", properties };
  if (required.size > 0) merged["required"] = [...required];
  const [singleAdditional] = additionalSchemas;
  if (additionalSchemas.length === 1 && singleAdditional !== undefined)
    merged["additionalProperties"] = singleAdditional;
  else if (additionalSchemas.length > 1)
    merged["additionalProperties"] = { allOf: additionalSchemas };
  return merged;
};

const mergeAllOfMembers = (
  members: readonly unknown[],
  ctx: LowerContext,
): Result.Result<ExprPlan, SchemaPlanError> =>
  Result.gen(function* () {
    const objects = yield* collectAllOfObjects(members, ctx);
    const [single] = objects;
    if (objects.length === 0) return { kind: "unknown" };
    if (objects.length === 1 && single !== undefined)
      return yield* ctx.lower(single.node, { ...ctx, path: single.path });
    const properties = mergeProperties(objects);
    const required = yield* mergeRequired(objects);
    const additionalSchemas = mergeAdditional(objects);
    return yield* ctx.lower(buildMergedObject(properties, required, additionalSchemas), ctx);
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
