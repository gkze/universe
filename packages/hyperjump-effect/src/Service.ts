/**
 * Live `Effect` adapter for the `@hyperjump/json-schema` registry, validation,
 * validator compilation, and bundling APIs consumed by this repository.
 */
import * as Bundle from "@hyperjump/json-schema/bundle";
import * as Core from "@hyperjump/json-schema";
import type {
  OutputFormat,
  OutputFormats,
  SchemaObject,
  ValidationOptions,
  Validator,
} from "@hyperjump/json-schema";
import { tryEffect, tryPromise } from "#Errors";
import type { BundleOptions } from "@hyperjump/json-schema/bundle";
import { Effect } from "effect";
import type { HyperjumpFailure } from "#Errors";
import type { JSONValue } from "#Instance";
import type { Scope } from "effect";

/** Effect interface for the `@hyperjump/json-schema` APIs this repository uses. */
export type HyperjumpService = {
  readonly withRegisteredSchema: (
    schema: SchemaObject | boolean,
    retrievalURI: string,
    contextDialectID?: string,
  ) => Effect.Effect<string, HyperjumpFailure, Scope.Scope>;
  readonly validate: <Out extends OutputFormat = "FLAG">(
    url: string,
    value: JSONValue,
    options?: Out | ValidationOptions<Out>,
  ) => Effect.Effect<OutputFormats[Out], HyperjumpFailure>;
  readonly compileValidator: (url: string) => Effect.Effect<Validator, HyperjumpFailure>;
  readonly bundle: <Result = SchemaObject>(
    uri: string,
    options?: BundleOptions,
  ) => Effect.Effect<Result, HyperjumpFailure>;
};

const liveRegistry = {
  withRegisteredSchema: (
    schema: SchemaObject | boolean,
    retrievalURI: string,
    contextDialectID?: string,
  ) =>
    Effect.acquireRelease(
      tryEffect("registerSchema", () => {
        Core.registerSchema(schema, retrievalURI, contextDialectID);
        return retrievalURI;
      }),
      (uri) =>
        tryEffect("unregisterSchema", () => {
          Core.unregisterSchema(uri);
        }).pipe(Effect.ignore),
    ),
};

/* oxlint-disable typescript/promise-function-async -- Effect.tryPromise owns the promise boundary. */
const liveValidation = {
  validate: <Out extends OutputFormat = "FLAG">(
    url: string,
    value: JSONValue,
    options?: Out | ValidationOptions<Out>,
  ) => tryPromise("validate", () => Core.validate(url, value, options)),
  compileValidator: (url: string) => tryPromise("compileValidator", () => Core.validate(url)),
  bundle: <Result = SchemaObject>(uri: string, options?: BundleOptions) =>
    tryPromise("bundle", () => Bundle.bundle<Result>(uri, options)),
};
/* oxlint-enable typescript/promise-function-async */

/** Live implementation of {@link HyperjumpService}. */
export const liveService: HyperjumpService = {
  ...liveRegistry,
  ...liveValidation,
};
