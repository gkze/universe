/**
 * Oxlint's native rules, in-process, as Effects. The types and the loader
 * (#native.js, #native.d.ts) are napi-rs's, generated from src/native.rs by
 * `mise run oxlint-effect:build`; this module only lifts the native calls
 * into Effect. JS plugins and type-aware rules don't run in-process.
 */
import * as Native from "#native";
import { Effect, Schema } from "effect";
import type { OxlintConfig } from "oxlint";

export type { Diagnostic } from "#native";
export type { OxlintConfig } from "oxlint";

/** Oxlint rejected the config, or the native module failed. */
export class OxlintError extends Schema.TaggedError<OxlintError>()("OxlintError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

/**
 * Lint `sourceText` as the file `fileName` (its extension picks the parser),
 * with `config` in `.oxlintrc.json` form; Oxlint's defaults without one.
 */
export const lintText = Effect.fn("Oxlint.lintText")(function* (
  fileName: string,
  sourceText: string,
  config?: OxlintConfig,
) {
  return yield* Effect.try({
    try: () => Native.lintText(fileName, sourceText, config),
    catch: (cause) =>
      new OxlintError({
        message: cause instanceof Error ? cause.message : `can't lint ${fileName}`,
        cause,
      }),
  });
});
