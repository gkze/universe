/**
 * Tagged error hierarchy and lifting helpers for `@hyperjump/json-schema`.
 *
 * Every synchronous or asynchronous Hyperjump boundary goes through
 * {@link tryEffect} or {@link tryPromise} so upstream exceptions normalize into
 * a discriminated union of tagged `Effect` errors.
 */
import { Data, Effect } from "effect";
import type { Output } from "@hyperjump/json-schema";
import { InvalidSchemaError as UpstreamInvalidSchemaError } from "@hyperjump/json-schema";

/** A failing Hyperjump validation output payload. */
export type InvalidOutput = Output & { readonly valid: false };

/** Hyperjump rejected a schema against its metaschema. */
export class InvalidSchemaError extends Data.TaggedError("InvalidSchemaError")<{
  readonly operation: string;
  readonly message: string;
  readonly output: InvalidOutput;
  readonly cause: UpstreamInvalidSchemaError;
}> {}

/** General Hyperjump runtime, registry, resolution, or compiler failure. */
export class HyperjumpError extends Data.TaggedError("HyperjumpError")<{
  readonly operation: string;
  readonly message: string;
  readonly cause?: unknown;
}> {}

/** Every typed failure a Hyperjump operation can produce. */
export type HyperjumpFailure = HyperjumpError | InvalidSchemaError;

/**
 * Classify an unknown Hyperjump exception into its canonical tagged error.
 * @param operation - Name of the Hyperjump operation that failed.
 * @param cause - Thrown or rejected value.
 * @returns A typed {@link HyperjumpFailure}.
 */
export const classifyError = (operation: string, cause: unknown): HyperjumpFailure => {
  if (cause instanceof UpstreamInvalidSchemaError)
    return new InvalidSchemaError({
      operation,
      message: cause.message || `${operation}: invalid schema`,
      output: cause.output,
      cause,
    });

  return new HyperjumpError({
    operation,
    message: cause instanceof Error ? cause.message : `${operation}: ${String(cause)}`,
    cause,
  });
};

/**
 * Lift a synchronous Hyperjump call into an `Effect` with normalized errors.
 * @param operation - Operation name attached to any failure.
 * @param thunk - Synchronous Hyperjump invocation.
 * @returns An Effect succeeding with the call's result or failing with {@link HyperjumpFailure}.
 */
export const tryEffect = <Value>(
  operation: string,
  thunk: () => Value,
): Effect.Effect<Value, HyperjumpFailure> =>
  Effect.try({
    try: thunk,
    catch: (cause) => classifyError(operation, cause),
  });

/**
 * Lift an asynchronous Hyperjump call into an `Effect` with normalized errors.
 * @param operation - Operation name attached to any failure.
 * @param thunk - Promise-returning Hyperjump invocation.
 * @returns An Effect succeeding with the resolved value or failing with {@link HyperjumpFailure}.
 */
export const tryPromise = <Value>(
  operation: string,
  thunk: () => Promise<Value>,
): Effect.Effect<Value, HyperjumpFailure> =>
  Effect.tryPromise({
    try: thunk,
    catch: (cause) => classifyError(operation, cause),
  });
