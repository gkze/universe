/**
 * Tagged errors shared by the schema codegen pipeline stages.
 */
import { Data } from "effect";

/** Failure at any stage of the schema codegen pipeline. */
export class CodegenError extends Data.TaggedError("CodegenError")<{
  readonly stage: "hyperjump" | "plan" | "emit" | "oxfmt" | "oxlint" | "tsrs" | "commit";
  readonly message: string;
  readonly cause?: unknown;
}> {}
