/**
 * Keyword classification tables shared by the JSON Schema lowering passes.
 */
import type { SchemaNode } from "#SchemaNode";

/** Annotation and non-validating keywords ignored during lowering. */
export const annotationKeywords: ReadonlySet<string> = new Set([
  "$anchor",
  "$comment",
  "$defs",
  "$dynamicAnchor",
  "$id",
  "$schema",
  "$vocabulary",
  "contentEncoding",
  "contentMediaType",
  "default",
  "definitions",
  "deprecated",
  "description",
  "example",
  "examples",
  "format",
  "readOnly",
  "title",
  "writeOnly",
]);

/** Validation keywords the planner does not model and therefore refuses. */
export const unsupportedValidationKeywords: readonly string[] = [
  "$dynamicRef",
  "$recursiveAnchor",
  "$recursiveRef",
  "additionalItems",
  "contains",
  "contentSchema",
  "dependencies",
  "dependentRequired",
  "dependentSchemas",
  "else",
  "if",
  "maxContains",
  "maxProperties",
  "minContains",
  "minProperties",
  "not",
  "patternProperties",
  "propertyNames",
  "then",
  "unevaluatedItems",
  "unevaluatedProperties",
  "uniqueItems",
];

/** Keywords an inline object member may carry when merging `allOf`. */
export const objectMemberKeywords: ReadonlySet<string> = new Set([
  "additionalProperties",
  "properties",
  "required",
  "type",
]);

/**
 * Find a present, non-annotation keyword outside the allowed set.
 * @param obj - Schema node to inspect.
 * @param allowed - Keywords the caller models explicitly.
 * @returns The first unexpected keyword, if any.
 */
export const unexpectedKeyword = (
  obj: SchemaNode,
  allowed: ReadonlySet<string>,
): string | undefined =>
  Object.keys(obj).find(
    (key) => obj[key] !== undefined && !annotationKeywords.has(key) && !allowed.has(key),
  );

/**
 * Find the first unsupported validation keyword present on a schema node.
 * @param obj - Schema node to inspect.
 * @returns The first unsupported keyword, if any.
 */
export const firstUnsupportedKeyword = (obj: SchemaNode): string | undefined =>
  unsupportedValidationKeywords.find((keyword) => obj[keyword] !== undefined);
