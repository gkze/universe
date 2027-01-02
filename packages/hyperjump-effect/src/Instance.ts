/**
 * JSON value type accepted by Hyperjump's validation APIs.
 */
import type { fromJs } from "@hyperjump/json-schema/instance/experimental";

/** JSON value accepted by Hyperjump's instance and validation APIs. */
export type JSONValue = Parameters<typeof fromJs>[0];
