/**
 * Load upstream JSON Schemas (Draft-4, Draft-7, 2019-09, or 2020-12) as
 * spec-compliant Effect 4 runtime `Schema` values, either from raw JSON text or
 * from a mise-pinned `http:` tool directory.
 *
 * Effect's built-in `SchemaRepresentation.fromJsonSchemaDocument` only models
 * the structural type subset and rejects `not`, `if`/`then`/`else`, `oneOf`
 * exclusivity, `dependent*`, `patternProperties`, and non-`#/$defs/` `$ref`s.
 * Wrapping `@cfworker/json-schema` in `Schema.makeFilter` preserves full
 * specification compliance while composing with Effect `Schema` codecs (for
 * example via `Schema.decodeTo`) to attach static TypeScript types.
 */
import * as Subprocess from "#Subprocess";
import { Array, Effect, FileSystem, Path, Predicate, Record, Schema } from "effect";
import type { Schema as CfSchema, OutputUnit, SchemaDraft } from "@cfworker/json-schema";
import { Validator } from "@cfworker/json-schema";

/** Loading or compiling a JSON Schema document failed. */
export class JsonSchemaError extends Schema.TaggedError<JsonSchemaError>()("JsonSchemaError", {
  message: Schema.String,
}) {}

const JsonRecordSchema = Schema.Record(Schema.String, Schema.Unknown);
const JsonRecordFromString = Schema.fromJsonString(JsonRecordSchema);
const decodeJsonRecord = Schema.decodeUnknownEffect(JsonRecordFromString);

const pointerPrefix = "#/";

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  Predicate.isObject(value) && !Array.isArray(value);

const draftPatterns: readonly (readonly [string, SchemaDraft])[] = [
  ["2020-12", "2020-12"],
  ["2019-09", "2019-09"],
  ["draft-07", "7"],
  ["draft-04", "4"],
];

const detectDraft = (raw: Readonly<Record<string, unknown>>): SchemaDraft => {
  const uri = raw["$schema"];
  if (!Predicate.isString(uri)) {
    return "7";
  }
  const match = draftPatterns.find(([needle]) => uri.includes(needle));
  return match === undefined ? "7" : match[1];
};

const isExternalRef = (record: Readonly<Record<string, unknown>>): boolean => {
  const ref = record["$ref"];
  return Predicate.isString(ref) && !ref.startsWith("#");
};

// Replace external (non-`#`) `$ref` subschemas with `{}` so offline schemas
// like SchemaStore's `package.json` validate without network fetches while
// preserving every internal `#/...` reference and all JSON Schema keywords.
const stripExternalRefs = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map((item) => stripExternalRefs(item));
  }
  if (!isRecord(value)) {
    return value;
  }
  return isExternalRef(value) ? {} : Record.map(value, (entry) => stripExternalRefs(entry));
};

const stripExternalRefsRecord = (record: Readonly<Record<string, unknown>>): CfSchema =>
  isExternalRef(record) ? {} : Record.map(record, (entry) => stripExternalRefs(entry));

const parsePointer = (location: string): readonly PropertyKey[] =>
  location.startsWith(pointerPrefix)
    ? location
        .slice(pointerPrefix.length)
        .split("/")
        .map((segment) => segment.replaceAll("~1", "/").replaceAll("~0", "~"))
    : [];

const toFilterIssue = (unit: OutputUnit): Schema.FilterIssue => {
  const path = parsePointer(unit.instanceLocation);
  return path.length === 0 ? unit.error : { path, issue: unit.error };
};

/**
 * Convert a parsed JSON Schema object into an Effect `Schema.Codec<unknown>`
 * backed by `@cfworker/json-schema`.
 * @param raw - Parsed JSON Schema document object.
 * @returns Runtime Effect Schema validating against `raw`.
 */
export const fromDocument = (
  raw: Readonly<Record<string, unknown>>,
): Effect.Effect<Schema.Codec<unknown>, JsonSchemaError> =>
  Effect.try({
    try: () => {
      const draft = detectDraft(raw);
      const prepared = stripExternalRefsRecord(raw);
      const validator = new Validator(prepared, draft, false);
      const filter = Schema.makeFilter<unknown>((input) => {
        const result = validator.validate(input);
        if (result.valid) {
          return true;
        }
        return result.errors.length > 0
          ? result.errors.map((unit) => toFilterIssue(unit))
          : "Value does not match JSON Schema";
      });
      return Schema.Unknown.check(filter);
    },
    catch: (cause) =>
      new JsonSchemaError({
        message: cause instanceof Error ? cause.message : String(cause),
      }),
  });

/**
 * Decode a JSON Schema from raw JSON text into an Effect `Schema.Codec<unknown>`.
 * @param json - Raw JSON Schema text.
 * @returns Runtime Effect Schema validating against the document.
 */
export const fromJson = (json: string): Effect.Effect<Schema.Codec<unknown>, JsonSchemaError> =>
  decodeJsonRecord(json).pipe(
    Effect.mapError((cause) => new JsonSchemaError({ message: cause.message })),
    Effect.flatMap(fromDocument),
  );

/**
 * Read a JSON Schema file from disk and compile it into an Effect `Schema.Codec<unknown>`.
 * @param filePath - Absolute path to the `.json` schema file.
 * @returns Runtime Effect Schema validating against the file.
 */
export const fromFile = Effect.fn("JsonSchema.fromFile")(function* (filePath: string) {
  const fs = yield* FileSystem.FileSystem;
  const text = yield* fs.readFileString(filePath);
  return yield* fromJson(text);
});

/**
 * Resolve a mise-pinned `http:` tool containing an official JSON Schema and
 * compile `filename` from its install directory.
 * @param tool - Mise tool specifier (e.g. `"http:schemastore-package-json"`).
 * @param filename - File name inside `mise where <tool>`.
 * @returns Runtime Effect Schema validating against the pinned official schema.
 */
export const fromMiseTool = Effect.fn("JsonSchema.fromMiseTool")(function* (
  tool: string,
  filename: string,
) {
  const path = yield* Path.Path;
  const dir = (yield* Subprocess.output(["mise", "where", tool])).trim();
  return yield* fromFile(path.join(dir, filename));
});
