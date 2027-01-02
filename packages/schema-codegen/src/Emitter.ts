/**
 * Lazy loader and Effect wrapper for the native Oxc AST schema emitter.
 */
import { CodegenError } from "#Errors";
import { Effect } from "effect";
import type { SchemaPlan } from "#SchemaPlan";

/* oxlint-disable typescript/promise-function-async -- Effect.tryPromise owns the promise boundary. */
const loadNative = () => import("#native");
/* oxlint-enable typescript/promise-function-async */

const numericCheckDigits =
  /(?<=\bSchema\.(?:isGreaterThanOrEqualTo|isLessThanOrEqualTo|isGreaterThan|isLessThan|isMultipleOf|isMinLength|isMaxLength|Literal)\(-?)\d{5,}(?=\))/gu;

// Oxc_codegen prints runtime NumericLiteral values via ryu_js without underscores;
// group 5+-digit integers to satisfy unicorn/numeric-separators-style.
const insertNumericSeparators = (source: string): string =>
  source.replaceAll(numericCheckDigits, (digits) => digits.replaceAll(/\B(?=(?:\d{3})+$)/gu, "_"));

/**
 * Emit a TypeScript module from a {@link SchemaPlan} through `#native`.
 * @param plan - Serializable schema plan.
 * @returns TypeScript source from the native Oxc emitter.
 */
export const emitSchemaPlan = (plan: SchemaPlan): Effect.Effect<string, CodegenError> =>
  Effect.gen(function* () {
    const native = yield* Effect.tryPromise({
      try: loadNative,
      catch: (cause) =>
        new CodegenError({
          stage: "emit",
          message: `cannot load the native schema emitter: ${String(cause)}`,
          cause,
        }),
    });
    const raw = yield* Effect.try({
      try: () => native.emitSchemaModule(JSON.stringify(plan)),
      catch: (cause) =>
        new CodegenError({
          stage: "emit",
          message: `Oxc AST emission failed: ${String(cause)}`,
          cause,
        }),
    });
    return insertNumericSeparators(raw);
  });
