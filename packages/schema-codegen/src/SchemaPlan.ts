/**
 * Shared serializable AST plan types and identifier sanitization for
 * `@universe/schema-codegen`.
 */
import { Data } from "effect";

/** A JSON Schema construct the planner cannot lower without silently weakening the schema. */
export class SchemaPlanError extends Data.TaggedError("SchemaPlanError")<{
  readonly path: string;
  readonly keyword: string;
  readonly message: string;
}> {}

/** A single constraint check lowered to `Schema.check(...)`. */
export type CheckPlan =
  | { readonly kind: "int" }
  | { readonly kind: "minLength"; readonly min: number }
  | { readonly kind: "maxLength"; readonly max: number }
  | { readonly kind: "pattern"; readonly pattern: string }
  | { readonly kind: "greaterThanOrEqualTo"; readonly value: number }
  | { readonly kind: "lessThanOrEqualTo"; readonly value: number }
  | { readonly kind: "greaterThan"; readonly value: number }
  | { readonly kind: "lessThan"; readonly value: number }
  | { readonly kind: "multipleOf"; readonly divisor: number }
  | { readonly kind: "notRequired"; readonly keys: readonly string[] };

/** A single field inside a lowered `Schema.Struct` or `Schema.StructWithRest`. */
export type StructFieldPlan = {
  readonly key: string;
  readonly schema: ExprPlan;
  readonly optional: boolean;
};

/** Recursive `Effect` Schema expression AST plan consumed by `src/native.rs`. */
export type ExprPlan =
  | { readonly kind: "string" }
  | { readonly kind: "number" }
  | { readonly kind: "boolean" }
  | { readonly kind: "null" }
  | { readonly kind: "unknown" }
  | { readonly kind: "void" }
  | { readonly kind: "never" }
  | { readonly kind: "literalString"; readonly value: string }
  | { readonly kind: "literalNumber"; readonly value: number }
  | { readonly kind: "literalBoolean"; readonly value: boolean }
  | { readonly kind: "array"; readonly item: ExprPlan }
  | {
      readonly kind: "tuple";
      readonly elements: readonly ExprPlan[];
      readonly rest?: ExprPlan;
    }
  | { readonly kind: "record"; readonly key: ExprPlan; readonly value: ExprPlan }
  | {
      readonly kind: "struct";
      readonly fields: readonly StructFieldPlan[];
      readonly rest?: ExprPlan;
    }
  | { readonly kind: "union"; readonly members: readonly ExprPlan[] }
  | { readonly kind: "ref"; readonly name: string }
  | { readonly kind: "suspend"; readonly name: string }
  | { readonly kind: "pipe"; readonly target: ExprPlan; readonly checks: readonly CheckPlan[] };

/** One named definition emitted before the root export. */
export type DefinitionPlan = {
  readonly name: string;
  readonly expr: ExprPlan;
};

/** Complete Effect Schema module plan passed to `#native.emitSchemaModule`. */
export type SchemaPlan = {
  readonly headerComment?: string;
  readonly exportName: string;
  readonly definitions: readonly DefinitionPlan[];
  readonly rootExpr: ExprPlan;
};

const firstCollisionSuffix = 2;

/**
 * Convert an arbitrary `$defs` / `$ref` key into a valid PascalCase TypeScript identifier.
 * @param raw - Raw reference key.
 * @param prefix - Fallback prefix if the key has no leading letter.
 * @returns Sanitized identifier.
 */
export const sanitizeIdentifier = (raw: string, prefix = "Def"): string => {
  const parts = raw
    .replaceAll(/[^A-Za-z0-9]+/gu, " ")
    .trim()
    .split(/\s+/u)
    .filter((part) => part.length > 0);
  const joined = parts.map((part) => `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`).join("");
  if (joined.length === 0) return prefix;
  return /^[A-Za-z_]/u.test(joined) ? joined : `${prefix}${joined}`;
};

/**
 * Allocate a collision-free identifier within `used`, mutating `used` in place.
 * @param base - Preferred identifier.
 * @param used - Set of already-allocated names.
 * @returns Unique identifier.
 */
export const allocateUniqueName = (base: string, used: Set<string>): string => {
  let candidate = base;
  let suffix = firstCollisionSuffix;
  while (used.has(candidate)) {
    candidate = `${base}${String(suffix)}`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
};
