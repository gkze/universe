/**
 * Pure object-merging helpers for `allOf` combinators in `@universe/schema-codegen`.
 */
import { Predicate, Result } from "effect";
import { asSchemaNode, fail } from "#SchemaNode";
import type { SchemaNode } from "#SchemaNode";
import type { SchemaPlanError } from "#SchemaPlan";

/** A validated inline-object `allOf` member with its JSON Pointer path. */
export type AllOfObject = {
  readonly node: SchemaNode;
  readonly path: string;
};

/**
 * Reject merging multiple `allOf` object members when any declares `additionalProperties: false`.
 * @param objects - Collected object members.
 * @returns The object members, or a `SchemaPlanError` if a closed object is merged.
 */
export const rejectClosedMerge = (
  objects: readonly AllOfObject[],
): Result.Result<readonly AllOfObject[], SchemaPlanError> => {
  const closed =
    objects.length > 1
      ? objects.find((item) => item.node["additionalProperties"] === false)
      : undefined;
  return closed === undefined
    ? Result.succeed(objects)
    : fail(
        closed.path,
        "additionalProperties",
        "cannot merge allOf members that use additionalProperties: false",
      );
};

/**
 * Merge `properties` maps across object `allOf` members.
 * @param members - Object members to merge.
 * @returns Combined property map.
 */
export const mergeProperties = (members: readonly AllOfObject[]): Record<string, unknown> => {
  const merged: Record<string, unknown> = {};
  for (const member of members) {
    const properties = asSchemaNode(member.node["properties"]) ?? {};
    for (const [key, value] of Object.entries(properties)) {
      const existing = merged[key];
      merged[key] = existing === undefined ? value : { allOf: [existing, value] };
    }
  }
  return merged;
};

/**
 * Collect the union of `required` property names across object `allOf` members.
 * @param members - Object members to merge.
 * @returns Deduplicated required key set.
 */
export const mergeRequired = (
  members: readonly AllOfObject[],
): Result.Result<ReadonlySet<string>, SchemaPlanError> => {
  const required = new Set<string>();
  for (const member of members) {
    const raw = member.node["required"];
    if (raw !== undefined) {
      if (!Array.isArray(raw))
        return fail(member.path, "required", "required must be an array of strings");
      for (const item of raw) {
        if (!Predicate.isString(item))
          return fail(member.path, "required", "required entries must be strings");
        required.add(item);
      }
    }
  }
  return Result.succeed(required);
};

/**
 * Collect schema-valued `additionalProperties` entries across object `allOf` members.
 * @param members - Object members to merge.
 * @returns Schema-valued `additionalProperties` entries.
 */
export const mergeAdditional = (members: readonly AllOfObject[]): readonly unknown[] => {
  const schemas: unknown[] = [];
  for (const member of members) {
    const additional = member.node["additionalProperties"];
    if (Predicate.isObject(additional)) schemas.push(additional);
  }
  return schemas;
};

/**
 * Build a merged object schema node from combined `properties`, `required`, and `additionalProperties`.
 * @param properties - Merged property map.
 * @param required - Merged required keys.
 * @param additionalSchemas - Merged schema-valued `additionalProperties`.
 * @returns Synthetic object schema node.
 */
export const buildMergedObject = (
  properties: Record<string, unknown>,
  required: ReadonlySet<string>,
  additionalSchemas: readonly unknown[],
): Record<string, unknown> => {
  const merged: Record<string, unknown> = { type: "object", properties };
  if (required.size > 0) merged["required"] = [...required];
  const [singleAdditional] = additionalSchemas;
  if (additionalSchemas.length === 1 && singleAdditional !== undefined)
    merged["additionalProperties"] = singleAdditional;
  else if (additionalSchemas.length > 1)
    merged["additionalProperties"] = { allOf: additionalSchemas };
  return merged;
};
