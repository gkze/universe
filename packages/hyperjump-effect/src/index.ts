/**
 * Public entrypoint for `@universe/hyperjump-effect`.
 *
 * Exposes the {@link Hyperjump} Effect service for scoped schema registration,
 * validation, validator compilation, and bundling. Import submodules directly
 * (`@universe/hyperjump-effect/Dialects`, `@universe/hyperjump-effect/Errors`,
 * `@universe/hyperjump-effect/Instance`) for dialect loaders, tagged errors,
 * and the JSON value type.
 */
export { URI } from "@hyperjump/json-schema/bundle";
export { Hyperjump } from "#Hyperjump";

export type {
  Output,
  OutputFormat,
  OutputFormats,
  SchemaObject,
  ValidationOptions,
  Validator,
} from "@hyperjump/json-schema";
export type { BundleOptions, DefinitionNamingStrategy } from "@hyperjump/json-schema/bundle";
export type { Dialect, FormatPack } from "#Dialects";
export type { HyperjumpFailure, InvalidOutput } from "#Errors";
export type { HyperjumpLayerOptions, HyperjumpService } from "#Hyperjump";
export type { JSONValue } from "#Instance";
