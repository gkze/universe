/**
 * Shared JSON Schema node types, lowering context, and small Result helpers.
 */
import { Option, Predicate, Result } from "effect";
import type { ExprPlan } from "#SchemaPlan";
import { SchemaPlanError } from "#SchemaPlan";

/** A JSON Schema object node; boolean schemas are handled separately. */
export type SchemaNode = Record<string, unknown>;

/** Resolution environment shared by every node in one document. */
export type RefContext = {
  readonly baseUri: string | undefined;
  readonly emitted: Set<string>;
  readonly refAliases: ReadonlyMap<string, string>;
  readonly refNames: ReadonlyMap<string, string>;
};

/** Per-node lowering context. */
export type LowerContext = {
  readonly env: RefContext;
  readonly path: string;
  readonly lower: LowerFn;
};

/** Recursive schema-node lowering function. */
export type LowerFn = (
  node: unknown,
  ctx: LowerContext,
) => Result.Result<ExprPlan, SchemaPlanError>;

/**
 * Narrow an unknown JSON value to a schema object.
 * @param value - Raw JSON value.
 * @returns The node record, or `undefined` for non-object values.
 */
export const asSchemaNode = (value: unknown): SchemaNode | undefined =>
  Predicate.isObject(value) ? value : undefined;

/**
 * Create a failed lowering Result carrying the construct's path and keyword.
 * @param path - JSON Pointer path of the failing node.
 * @param keyword - JSON Schema keyword that caused the failure.
 * @param message - Human-readable failure description.
 * @returns A failed {@link Result}.
 */
export const fail = (
  path: string,
  keyword: string,
  message: string,
): Result.Result<never, SchemaPlanError> =>
  Result.fail(new SchemaPlanError({ path, keyword, message }));

/**
 * Return a copy of `ctx` with an appended path segment.
 * @param ctx - Current lowering context.
 * @param segment - Path segment to append.
 * @returns Context scoped to the child node.
 */
export const childContext = (ctx: LowerContext, segment: string): LowerContext => ({
  ...ctx,
  path: `${ctx.path}/${segment}`,
});

/**
 * Read an optional numeric keyword, failing on a non-number value.
 * @param obj - Schema node carrying the keyword.
 * @param keyword - Numeric keyword name.
 * @param path - JSON Pointer path for errors.
 * @returns The number when present.
 */
export const optionalNumber = (
  obj: SchemaNode,
  keyword: string,
  path: string,
): Result.Result<Option.Option<number>, SchemaPlanError> => {
  const value = obj[keyword];
  if (value === undefined) return Result.succeed(Option.none<number>());
  return Predicate.isNumber(value)
    ? Result.succeed(Option.some(value))
    : fail(path, keyword, `${keyword} must be a number`);
};

/**
 * Read the `required` string array as a set.
 * @param obj - Schema node carrying `required`.
 * @param path - JSON Pointer path for errors.
 * @returns Required property names.
 */
export const requiredKeys = (
  obj: SchemaNode,
  path: string,
): Result.Result<ReadonlySet<string>, SchemaPlanError> => {
  const raw = obj["required"];
  if (raw === undefined) return Result.succeed(new Set<string>());
  if (!Array.isArray(raw)) return fail(path, "required", "required must be an array of strings");
  const keys = new Set<string>();
  for (const item of raw) {
    if (!Predicate.isString(item))
      return fail(path, "required", "required entries must be strings");
    keys.add(item);
  }
  return Result.succeed(keys);
};

/**
 * Collapse a member list into a single expression or a union.
 * @param members - Union member expressions.
 * @returns A single expression, `never`, or `union`.
 */
export const collapseUnion = (members: readonly ExprPlan[]): ExprPlan => {
  const [first] = members;
  if (members.length === 0) return { kind: "never" };
  if (members.length === 1 && first !== undefined) return first;
  return { kind: "union", members };
};
