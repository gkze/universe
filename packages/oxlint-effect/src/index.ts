/**
 * Oxlint's native rules, in-process, as Effects. The types and the loader
 * (#native.js, #native.d.ts) are napi-rs's, generated from src/native.rs by
 * `mise run oxlint-effect:build`; this module defines the {@link Oxlint} port
 * and lifts the native calls into an Effect layer. JS plugins and type-aware
 * rules don't run in-process.
 */
import type * as Native from "#native";
import { Context, Effect, Layer, Option, Schema } from "effect";
import type { OxlintConfig } from "oxlint";

export type { Severity } from "#native";
export type { OxlintConfig } from "oxlint";

/** A labeled span inside a lint diagnostic. */
export type ErrorLabel = {
  readonly message: Option.Option<string>;
  readonly start: number;
  readonly end: number;
};

/** One lint diagnostic, with optional fields represented as `Option`. */
export type Diagnostic = {
  readonly code: Option.Option<string>;
  readonly severity: Native.Severity;
  readonly message: string;
  readonly labels: readonly ErrorLabel[];
  readonly helpMessage: Option.Option<string>;
  readonly url: Option.Option<string>;
};

const toLabel = (label: Native.ErrorLabel): ErrorLabel => ({
  message: Option.fromNullishOr(label.message),
  start: label.start,
  end: label.end,
});

const toDiagnostic = (diagnostic: Native.Diagnostic): Diagnostic => ({
  code: Option.fromNullishOr(diagnostic.code),
  severity: diagnostic.severity,
  message: diagnostic.message,
  labels: diagnostic.labels.map(toLabel),
  helpMessage: Option.fromNullishOr(diagnostic.helpMessage),
  url: Option.fromNullishOr(diagnostic.url),
});

/** Oxlint rejected the config, or the native module failed. */
export class OxlintError extends Schema.TaggedError<OxlintError>()("OxlintError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

/* oxlint-disable typescript/promise-function-async -- Effect.tryPromise owns the promise boundary. */
const loadNative = () => import("#native");
/* oxlint-enable typescript/promise-function-async */

const lintNative = Effect.fn("Oxlint.lintNative")(function* (
  fileName: string,
  sourceText: string,
  config?: OxlintConfig,
) {
  const native = yield* Effect.tryPromise({
    try: loadNative,
    catch: (cause) =>
      new OxlintError({
        message:
          cause instanceof Error ? cause.message : `can't load native linter for ${fileName}`,
        cause,
      }),
  });
  const raw = yield* Effect.try({
    try: () => native.lintText(fileName, sourceText, config),
    catch: (cause) =>
      new OxlintError({
        message: cause instanceof Error ? cause.message : `can't lint ${fileName}`,
        cause,
      }),
  });
  return raw.map((diagnostic) => toDiagnostic(diagnostic));
});

/** Port for in-process Oxlint linting. */
export class Oxlint extends Context.Service<
  Oxlint,
  {
    readonly lintText: (
      fileName: string,
      sourceText: string,
      config?: OxlintConfig,
    ) => Effect.Effect<readonly Diagnostic[], OxlintError>;
  }
>()("@universe/oxlint-effect/Oxlint") {
  /** Live adapter backed by the native napi-rs Oxlint module. */
  public static readonly layer: Layer.Layer<Oxlint> = Layer.succeed(Oxlint, {
    lintText: lintNative,
  });
}

/**
 * Lint `sourceText` as the file `fileName` (its extension picks the parser),
 * with `config` in `.oxlintrc.json` form; Oxlint's defaults without one.
 */
export const lintText = Effect.fn("Oxlint.lintText")(function* (
  fileName: string,
  sourceText: string,
  config?: OxlintConfig,
) {
  const linter = yield* Oxlint;
  return yield* linter.lintText(fileName, sourceText, config);
});
