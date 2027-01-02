/**
 * Composable `effect/cli` command for validating and bundling JSON Schema
 * documents with `@universe/hyperjump-effect`.
 */
import { Argument, Command, Flag } from "effect/cli";
import { Console, Effect, FileSystem, Path, Schema } from "effect";
import type { OutputFormat, SchemaObject } from "@hyperjump/json-schema";
import { Hyperjump } from "#Hyperjump";
import { HyperjumpError } from "#Errors";
import type { JSONValue } from "#Instance";

const jsonIndent = 2;
const decodeJSON = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json));

const readJSONFile = (filePath: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const raw = yield* fs.readFileString(filePath);
    return yield* decodeJSON(raw).pipe(
      Effect.mapError(
        (cause) =>
          new HyperjumpError({
            operation: "readJSONFile",
            message: `${filePath}: invalid JSON`,
            cause,
          }),
      ),
    );
  });

const isJSONArray = (value: Schema.Json): value is readonly Schema.Json[] => Array.isArray(value);

const toJSONValue = (input: Schema.Json): JSONValue => {
  if (isJSONArray(input)) return input.map((item) => toJSONValue(item));

  if (typeof input === "object" && input !== null) {
    const entries = Object.entries(input).map(([key, item]) => [key, toJSONValue(item)] as const);
    return Object.fromEntries(entries);
  }
  return input;
};

const isSchemaInput = (value: unknown): value is SchemaObject | boolean =>
  typeof value === "boolean" ||
  (typeof value === "object" && value !== null && !Array.isArray(value));

const toSchemaURI = (absolutePath: string) =>
  `https://universe.local/${encodeURI(absolutePath.replace(/^\/+/u, ""))}`;

const registerFile = (filePath: string, uri?: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const service = yield* Hyperjump;
    const resolved = path.resolve(filePath);
    const parsed = yield* readJSONFile(resolved);
    if (!isSchemaInput(parsed))
      return yield* new HyperjumpError({
        operation: "registerFile",
        message: `${resolved}: schema must be a JSON object or boolean`,
      });

    const targetURI = uri ?? toSchemaURI(resolved);
    return yield* service.withRegisteredSchema(parsed, targetURI);
  });

const resolveFlag = Flag.String("resolve").pipe(
  Flag.withAlias("r"),
  Flag.withDescription("Additional schema file to register for $ref resolution"),
  Flag.between(0, Number.MAX_SAFE_INTEGER),
);

const outputFormatFlag = Flag.Literals("output-format", ["FLAG", "BASIC", "DETAILED"]).pipe(
  Flag.withAlias("f"),
  Flag.withDefault("DETAILED"),
  Flag.withDescription("Hyperjump validation output format"),
);

const validateCommand = Command.make(
  "validate",
  {
    schema: Argument.String("schema").pipe(
      Argument.withDescription("Path to the JSON Schema file"),
    ),
    instance: Argument.String("instance").pipe(
      Argument.withDescription("Path to the JSON instance file"),
    ),
    resolve: resolveFlag,
    outputFormat: outputFormatFlag,
  },
  Effect.fn("hyperjumpEffect.cli.validate")(function* ({
    schema,
    instance,
    resolve,
    outputFormat,
  }) {
    const result = yield* Effect.scoped(
      Effect.gen(function* () {
        const service = yield* Hyperjump;
        yield* Effect.forEach(resolve, (extra) => registerFile(extra), { discard: true });
        const schemaURI = yield* registerFile(schema);
        const value = toJSONValue(yield* readJSONFile(instance));
        const format: OutputFormat = outputFormat;
        return yield* service.validate(schemaURI, value, format);
      }),
    ).pipe(Effect.provide(Hyperjump.layer));
    yield* Console.log(JSON.stringify(result, undefined, jsonIndent));
    if (!result.valid)
      yield* new HyperjumpError({
        operation: "validate",
        message: `${instance}: instance does not satisfy ${schema}`,
      });
  }),
).pipe(Command.withDescription("Validate a JSON instance against a JSON Schema file"));

const bundleCommand = Command.make(
  "bundle",
  {
    schema: Argument.String("schema").pipe(
      Argument.withDescription("Path to the root JSON Schema file"),
    ),
    resolve: resolveFlag,
    alwaysIncludeDialect: Flag.Boolean("always-include-dialect").pipe(
      Flag.withAlias("d"),
      Flag.withDefault(false),
      Flag.withDescription("Always include $schema on embedded bundled resources"),
    ),
  },
  Effect.fn("hyperjumpEffect.cli.bundle")(function* ({ schema, resolve, alwaysIncludeDialect }) {
    const bundled = yield* Effect.scoped(
      Effect.gen(function* () {
        const service = yield* Hyperjump;
        yield* Effect.forEach(resolve, (extra) => registerFile(extra), { discard: true });
        const schemaURI = yield* registerFile(schema);
        return yield* service.bundle(schemaURI, { alwaysIncludeDialect });
      }),
    ).pipe(Effect.provide(Hyperjump.layer));
    yield* Console.log(JSON.stringify(bundled, undefined, jsonIndent));
  }),
).pipe(Command.withDescription("Bundle a JSON Schema and its resolved references"));

/** Root `hyperjump-effect` CLI command. */
export const command = Command.make("hyperjump-effect").pipe(
  Command.withDescription("Validate and bundle JSON Schemas with @hyperjump/json-schema"),
  Command.withSubcommands([validateCommand, bundleCommand]),
);
