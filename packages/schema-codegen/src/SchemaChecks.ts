/**
 * Lower JSON Schema numeric, string, and array constraints into Effect Schema
 * checks (`Schema.check(...)` compatible {@link CheckPlan} values).
 */
import type { CheckPlan, ExprPlan, SchemaPlanError } from "#SchemaPlan";
import { Option, Predicate, Result } from "effect";
import { asSchemaNode, fail, optionalNumber } from "#SchemaNode";
import type { SchemaNode } from "#SchemaNode";
import { unexpectedKeyword } from "#SchemaKeywords";

const optionalPattern = (
  obj: SchemaNode,
  path: string,
): Result.Result<Option.Option<CheckPlan>, SchemaPlanError> => {
  const { pattern } = obj;
  if (pattern === undefined) return Result.succeed(Option.none<CheckPlan>());
  return Predicate.isString(pattern)
    ? Result.succeed(Option.some({ kind: "pattern", pattern }))
    : fail(path, "pattern", "pattern must be a string");
};

/**
 * Build `minLength`, `maxLength`, and `pattern` checks for a string schema.
 * @param obj - String schema node.
 * @param path - JSON Pointer path for errors.
 * @returns Ordered string constraint checks.
 */
export const buildStringChecks = (
  obj: SchemaNode,
  path: string,
): Result.Result<readonly CheckPlan[], SchemaPlanError> =>
  Result.gen(function* () {
    const minLength = yield* optionalNumber(obj, "minLength", path);
    const maxLength = yield* optionalNumber(obj, "maxLength", path);
    const pattern = yield* optionalPattern(obj, path);
    const checks: CheckPlan[] = [];
    if (Option.isSome(minLength)) checks.push({ kind: "minLength", min: minLength.value });
    if (Option.isSome(maxLength)) checks.push({ kind: "maxLength", max: maxLength.value });
    if (Option.isSome(pattern)) checks.push(pattern.value);
    return checks;
  });

type ExclusiveBoundSpec = {
  readonly bound: number | undefined;
  readonly keyword: "exclusiveMinimum" | "exclusiveMaximum";
};

const exclusiveBound = (
  obj: SchemaNode,
  path: string,
  spec: ExclusiveBoundSpec,
): Result.Result<Option.Option<number>, SchemaPlanError> => {
  const value = obj[spec.keyword];
  if (value === undefined || value === false) return Result.succeed(Option.none<number>());
  if (value === true) {
    if (spec.bound === undefined)
      return fail(path, spec.keyword, `${spec.keyword}: true requires its bound`);
    return Result.succeed(Option.some(spec.bound));
  }
  return Predicate.isNumber(value)
    ? Result.succeed(Option.some(value))
    : fail(path, spec.keyword, `${spec.keyword} must be a number or boolean`);
};

const boundaryChecks = (
  obj: SchemaNode,
  path: string,
): Result.Result<readonly CheckPlan[], SchemaPlanError> =>
  Result.gen(function* () {
    const minimum = yield* optionalNumber(obj, "minimum", path);
    const maximum = yield* optionalNumber(obj, "maximum", path);
    const exclusiveMinimum = yield* exclusiveBound(obj, path, {
      bound: Option.getOrUndefined(minimum),
      keyword: "exclusiveMinimum",
    });
    const exclusiveMaximum = yield* exclusiveBound(obj, path, {
      bound: Option.getOrUndefined(maximum),
      keyword: "exclusiveMaximum",
    });
    const checks: CheckPlan[] = [];
    if (Option.isSome(minimum) && Option.isNone(exclusiveMinimum))
      checks.push({ kind: "greaterThanOrEqualTo", value: minimum.value });
    if (Option.isSome(exclusiveMinimum))
      checks.push({ kind: "greaterThan", value: exclusiveMinimum.value });
    if (Option.isSome(maximum) && Option.isNone(exclusiveMaximum))
      checks.push({ kind: "lessThanOrEqualTo", value: maximum.value });
    if (Option.isSome(exclusiveMaximum))
      checks.push({ kind: "lessThan", value: exclusiveMaximum.value });
    return checks;
  });

const multipleOfCheck = (
  obj: SchemaNode,
  path: string,
): Result.Result<Option.Option<CheckPlan>, SchemaPlanError> => {
  const { multipleOf } = obj;
  if (multipleOf === undefined) return Result.succeed(Option.none<CheckPlan>());
  if (!Predicate.isNumber(multipleOf) || multipleOf <= 0)
    return fail(path, "multipleOf", "multipleOf must be a positive number");
  return Result.succeed(Option.some({ kind: "multipleOf", divisor: multipleOf }));
};

const stringArray = (
  items: readonly unknown[],
  path: string,
): Result.Result<readonly string[], SchemaPlanError> =>
  items.every((item) => Predicate.isString(item))
    ? Result.succeed(items)
    : fail(path, "required", "not.required entries must be strings");

/**
 * Match a pure `{ not: { required: [...] } }` mutual-exclusion object check.
 * @param node - Candidate `allOf` member schema node.
 * @param path - JSON Pointer path for errors.
 * @returns A `notRequired` check result, or `undefined` when the node has another shape.
 */
export const tryNotRequiredCheck = (
  node: SchemaNode,
  path: string,
): Result.Result<CheckPlan, SchemaPlanError> | undefined => {
  if (!Object.hasOwn(node, "not") || unexpectedKeyword(node, new Set(["not"])) !== undefined)
    return undefined;
  const inner = asSchemaNode(node["not"]);
  if (inner === undefined || unexpectedKeyword(inner, new Set(["required"])) !== undefined)
    return undefined;
  const rawRequired = inner["required"];
  if (!Array.isArray(rawRequired) || rawRequired.length === 0) return undefined;
  return Result.map(stringArray(rawRequired, path), (keys) => ({ kind: "notRequired", keys }));
};

/**
 * Attach additional checks to an expression, flattening nested pipes.
 * @param target - Base lowered expression.
 * @param checks - Ordered checks to apply.
 * @returns The base expression or a piped expression carrying all checks.
 */
export const appendChecks = (target: ExprPlan, checks: readonly CheckPlan[]): ExprPlan => {
  if (checks.length === 0) return target;
  return target.kind === "pipe"
    ? { kind: "pipe", target: target.target, checks: [...target.checks, ...checks] }
    : { kind: "pipe", target, checks };
};

/**
 * Build integer and numeric bound checks for a number or integer schema.
 * @param obj - Numeric schema node.
 * @param integer - Whether `type: "integer"` requires an int check.
 * @param path - JSON Pointer path for errors.
 * @returns Ordered numeric constraint checks.
 */
export const buildNumberChecks = (
  obj: SchemaNode,
  integer: boolean,
  path: string,
): Result.Result<readonly CheckPlan[], SchemaPlanError> =>
  Result.gen(function* () {
    const bounds = yield* boundaryChecks(obj, path);
    const multipleOf = yield* multipleOfCheck(obj, path);
    const checks: CheckPlan[] = integer ? [{ kind: "int" }, ...bounds] : [...bounds];
    if (Option.isSome(multipleOf)) checks.push(multipleOf.value);
    return checks;
  });

/**
 * Build `minItems` and `maxItems` checks for an array or tuple schema.
 * @param obj - Array schema node.
 * @param path - JSON Pointer path for errors.
 * @returns Ordered array length checks.
 */
export const buildArrayChecks = (
  obj: SchemaNode,
  path: string,
): Result.Result<readonly CheckPlan[], SchemaPlanError> =>
  Result.gen(function* () {
    const minItems = yield* optionalNumber(obj, "minItems", path);
    const maxItems = yield* optionalNumber(obj, "maxItems", path);
    const checks: CheckPlan[] = [];
    if (Option.isSome(minItems)) checks.push({ kind: "minLength", min: minItems.value });
    if (Option.isSome(maxItems)) checks.push({ kind: "maxLength", max: maxItems.value });
    return checks;
  });

/**
 * Wrap a schema expression in `Schema.check(...)` when checks exist.
 * @param target - Base schema expression.
 * @param checks - Constraint checks to attach.
 * @returns The base expression or a `pipe` expression.
 */
export const attachChecks = (target: ExprPlan, checks: readonly CheckPlan[]): ExprPlan =>
  checks.length === 0 ? target : { kind: "pipe", target, checks };
