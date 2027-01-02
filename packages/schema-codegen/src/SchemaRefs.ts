/**
 * Reference resolution for bundled JSON Schema documents: local definition
 * pointers, absolute URIs, and relative references resolved against `$id`.
 */
import type { ExprPlan, SchemaPlanError } from "#SchemaPlan";
import { JsonPointer, Predicate, Result } from "effect";
import type { LowerContext, RefContext, SchemaNode } from "#SchemaNode";
import { allocateUniqueName, sanitizeIdentifier } from "#SchemaPlan";
import { asSchemaNode, fail } from "#SchemaNode";
import type { JsonSchema as JsonSchemaModule } from "effect";

const minimumDefinitionPointerTokens = 2;
const minimumComponentsPointerTokens = 3;
const negativeIndexOffset = -1;
const uriHashSuffix = "#";

/**
 * Apply a node's `$id` to the base URI used to resolve relative references.
 * @param obj - Schema node that may declare `$id`.
 * @param ctx - Current reference environment.
 * @returns Environment with the updated base URI.
 */
export const withBaseUri = (obj: SchemaNode, ctx: RefContext): RefContext => {
  const id = obj["$id"];
  if (!Predicate.isString(id) || id.length === 0) return ctx;
  if (ctx.baseUri !== undefined && URL.canParse(id, ctx.baseUri)) {
    const resolved = new URL(id, ctx.baseUri).href;
    return resolved === ctx.baseUri ? ctx : { ...ctx, baseUri: resolved };
  }
  return id === ctx.baseUri ? ctx : { ...ctx, baseUri: id };
};

const localRefKey = (ref: string): string | undefined => {
  const tokens = JsonPointer.parseUriFragment(ref);
  const [section, name] = tokens ?? [];
  if (section === "$defs" || section === "definitions")
    return tokens?.length === minimumDefinitionPointerTokens ? name : undefined;
  if (section === "components" && name === "schemas")
    return tokens?.length === minimumComponentsPointerTokens
      ? tokens[minimumComponentsPointerTokens]
      : undefined;
  return undefined;
};

const uriCandidates = (ref: string, baseUri: string | undefined): readonly string[] => {
  const candidates = [ref];
  if (ref.endsWith(uriHashSuffix)) candidates.push(ref.slice(0, negativeIndexOffset));
  if (baseUri !== undefined && URL.canParse(ref, baseUri)) {
    const resolved = new URL(ref, baseUri).href;
    candidates.push(resolved);
    if (resolved.endsWith(uriHashSuffix)) candidates.push(resolved.slice(0, negativeIndexOffset));
  }
  return candidates;
};

const resolveRefKey = (ref: string, ctx: RefContext): string | undefined => {
  if (ref.startsWith("#")) return localRefKey(ref);
  for (const candidate of uriCandidates(ref, ctx.baseUri)) {
    const key = ctx.refAliases.get(candidate);
    if (key !== undefined) return key;
  }
  return undefined;
};

/**
 * Lower a `$ref` to a named definition reference or suspend thunk.
 * @param ref - `$ref` string from the schema node.
 * @param ctx - Current lowering context.
 * @returns A `ref` or `suspend` expression.
 */
export const lowerRef = (
  ref: string,
  ctx: LowerContext,
): Result.Result<ExprPlan, SchemaPlanError> => {
  const key = resolveRefKey(ref, ctx.env);
  const name = key === undefined ? undefined : ctx.env.refNames.get(key);
  if (key === undefined || name === undefined)
    return fail(ctx.path, "$ref", `cannot resolve $ref "${ref}"`);
  return Result.succeed(
    ctx.env.emitted.has(key) ? { kind: "ref", name } : { kind: "suspend", name },
  );
};

type RefMaps = {
  readonly refAliases: Map<string, string>;
  readonly refNames: Map<string, string>;
  readonly used: Set<string>;
};

const registerDefinition = (key: string, definition: unknown, maps: RefMaps): void => {
  maps.refNames.set(key, allocateUniqueName(sanitizeIdentifier(key), maps.used));
  maps.refAliases.set(key, key);
  const id = asSchemaNode(definition)?.["$id"];
  if (Predicate.isString(id) && id.length > 0) maps.refAliases.set(id, key);
};

/**
 * Allocate unique TypeScript identifiers and aliases for document definitions.
 * @param doc - Normalized Draft 2020-12 document.
 * @param exportName - Root exported schema/type name.
 * @returns Definition keys, identifiers, and `$id` aliases.
 */
export const buildRefMaps = (
  doc: JsonSchemaModule.Document<"draft-2020-12">,
  exportName: string,
): {
  readonly defKeys: readonly string[];
  readonly refAliases: ReadonlyMap<string, string>;
  readonly refNames: ReadonlyMap<string, string>;
} => {
  const defKeys = Object.keys(doc.definitions).toSorted();
  const maps: RefMaps = {
    refAliases: new Map<string, string>(),
    refNames: new Map<string, string>(),
    used: new Set<string>([exportName, "Schema", "RegExp"]),
  };
  for (const key of defKeys) registerDefinition(key, doc.definitions[key], maps);
  return { defKeys, refAliases: maps.refAliases, refNames: maps.refNames };
};
