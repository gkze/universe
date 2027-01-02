/**
 * End-to-end, 100% in-memory JSON Schema -> Effect Schema codegen pipeline:
 *
 *   1. Validate metaschema & bundle via `@universe/hyperjump-effect`
 *   2. Normalize via Effect's `JsonSchema` module and lower it to `SchemaPlan` IR
 *      (`#Plan` / `#JsonSchemaLower`), rejecting unsupported constructs
 *   3. Build `oxc_ast` and emit TypeScript via the lazily loaded `#native` addon
 *      (`oxc_codegen`)
 *   4. Format in memory via `oxfmt`
 *   5. Lint in memory via `@universe/oxlint-effect`
 *   6. Type-check in memory via `@universe/tsrs-effect` (`OverlayFs`)
 *   7. Commit atomically to disk only after all gates pass (or verify in `--check` mode)
 */
import { Effect, FileSystem, Option, Path, Predicate, Schema } from "effect";
import { AtomicFile } from "effected/files/AtomicFile";
import { CodegenError } from "#Errors";
import { Hyperjump } from "@universe/hyperjump-effect";
import type { JsonSchema as JsonSchemaModule } from "effect";
import type { Oxlint } from "@universe/oxlint-effect";
import type { SchemaObject } from "@universe/hyperjump-effect";
import type { Tsrs } from "@universe/tsrs-effect";
import { checkText } from "@universe/tsrs-effect";
import { emitSchemaPlan } from "#Emitter";
import { format } from "oxfmt";
import { lintText } from "@universe/oxlint-effect";
import { planFromJSONSchema } from "#Plan";

export { CodegenError } from "#Errors";

/** Options for {@link generateSchemaModule}. */
export type GenerateOptions = {
  /** Root exported schema/type name (e.g. `StarshipConfig`). */
  readonly exportName: string;
  /** Target `.ts` file path (used for in-memory formatting, linting, and `tsrs` overlay). */
  readonly targetPath: string;
  /** Retrieval URI for registering the root schema in Hyperjump. */
  readonly schemaURI: string;
  /** Optional additional schemas to register for `$ref` resolution. */
  readonly extraSchemas?: readonly {
    readonly uri: string;
    readonly schema: SchemaObject | boolean;
  }[];
  /** Optional leading comment prepended before imports. */
  readonly headerComment?: string;
  /** Optional `tsconfig.json` path for `tsrs-effect`. */
  readonly tsconfigPath?: string;
  /** Optional working directory for `tsrs-effect`. */
  readonly cwd?: string;
};

/** Result of {@link generateSchemaModule} or {@link writeOrCheckSchema}. */
export type CodegenResult = {
  readonly targetPath: string;
  readonly code: string;
  readonly written: boolean;
};

const loadOxlintPolicy = Effect.gen(function* () {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const file = path.resolve(import.meta.dir, "../../../.oxlintrc.json");
  const text = yield* fs
    .readFileString(file)
    .pipe(
      Effect.mapError(
        (cause) => new CodegenError({ stage: "oxlint", message: `cannot read ${file}`, cause }),
      ),
    );
  const parsed = yield* Effect.try({
    try: () => Bun.JSONC.parse(text),
    catch: (cause) =>
      new CodegenError({ stage: "oxlint", message: `invalid JSONC in ${file}`, cause }),
  });
  return yield* Schema.decodeUnknownEffect(Schema.Record(Schema.String, Schema.Json))(parsed).pipe(
    Effect.mapError(
      (cause) => new CodegenError({ stage: "oxlint", message: `invalid config in ${file}`, cause }),
    ),
  );
});

const validateAndBundle = (
  rawSchema: SchemaObject,
  options: GenerateOptions,
): Effect.Effect<JsonSchemaModule.JsonSchema, CodegenError, Hyperjump> =>
  Effect.scoped(
    Effect.gen(function* () {
      const hj = yield* Hyperjump;
      for (const extra of options.extraSchemas ?? [])
        yield* hj.withRegisteredSchema(extra.schema, extra.uri);

      yield* hj.withRegisteredSchema(rawSchema, options.schemaURI);
      yield* hj.compileValidator(options.schemaURI);
      return yield* hj.bundle(options.schemaURI);
    }),
  ).pipe(
    Effect.mapError(
      (cause) =>
        new CodegenError({
          stage: "hyperjump",
          message: `JSON Schema validation/bundling failed: ${cause.message}`,
          cause,
        }),
    ),
    Effect.flatMap((bundled) =>
      Predicate.isObject(bundled)
        ? Effect.succeed(bundled)
        : Effect.fail(
            new CodegenError({
              stage: "hyperjump",
              message: "bundled JSON Schema must be an object",
            }),
          ),
    ),
  );

const formatInMemory = (targetPath: string, source: string): Effect.Effect<string, CodegenError> =>
  Effect.gen(function* () {
    const { code, errors } = yield* Effect.tryPromise({
      try: format.bind(undefined, targetPath, source, {}),
      catch: (cause) =>
        new CodegenError({
          stage: "oxfmt",
          message: `oxfmt failed for ${targetPath}: ${String(cause)}`,
          cause,
        }),
    });
    if (errors.length > 0)
      return yield* new CodegenError({
        stage: "oxfmt",
        message: `${targetPath}: ${errors.map((err) => err.message).join("\n")}`,
      });

    return code;
  });

const lintInMemory = (
  targetPath: string,
  code: string,
): Effect.Effect<void, CodegenError, FileSystem.FileSystem | Path.Path | Oxlint> =>
  Effect.gen(function* () {
    const config = yield* loadOxlintPolicy;
    const diagnostics = yield* lintText(targetPath, code, config).pipe(
      Effect.mapError(
        (cause) =>
          new CodegenError({
            stage: "oxlint",
            message: `oxlint failed for ${targetPath}: ${cause.message}`,
            cause,
          }),
      ),
    );
    if (diagnostics.length > 0) {
      const summary = diagnostics
        .map((item) => `${Option.getOrElse(item.code, () => item.severity)}: ${item.message}`)
        .join("\n");
      yield* Effect.fail(
        new CodegenError({ stage: "oxlint", message: `${targetPath}: lint errors:\n${summary}` }),
      );
    }
  });

const typeCheckInMemory = (
  targetPath: string,
  code: string,
  options: GenerateOptions,
): Effect.Effect<void, CodegenError, Tsrs> =>
  Effect.gen(function* () {
    const checkOptions =
      options.tsconfigPath === undefined && options.cwd === undefined
        ? undefined
        : {
            ...(options.tsconfigPath === undefined ? {} : { tsconfigPath: options.tsconfigPath }),
            ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
          };
    const diagnostics = yield* checkText(targetPath, code, checkOptions).pipe(
      Effect.mapError(
        (cause) =>
          new CodegenError({
            stage: "tsrs",
            message: `tsrs failed for ${targetPath}: ${cause.message}`,
            cause,
          }),
      ),
    );
    const errors = diagnostics.filter((item) => item.category === "error");
    if (errors.length > 0) {
      const summary = errors.map((item) => `TS${String(item.code)}: ${item.message}`).join("\n");
      yield* Effect.fail(
        new CodegenError({ stage: "tsrs", message: `${targetPath}: type errors:\n${summary}` }),
      );
    }
  });

/**
 * Run the full in-memory pipeline for `rawSchema` without touching `targetPath` on disk.
 * @param rawSchema - Raw JSON Schema object.
 * @param options - Export name, target path, URI, and optional check settings.
 * @returns Verified, formatted, linted, and type-checked TypeScript source.
 */
export const generateSchemaModule = (
  rawSchema: SchemaObject,
  options: GenerateOptions,
): Effect.Effect<
  string,
  CodegenError,
  FileSystem.FileSystem | Path.Path | Hyperjump | Oxlint | Tsrs
> =>
  Effect.gen(function* () {
    const bundled = yield* validateAndBundle(rawSchema, options);
    const header =
      options.headerComment ??
      `/* oxlint-disable eslint/id-length, eslint/max-lines, eslint/no-magic-numbers, eslint/no-use-before-define, unicorn/max-nested-calls -- Generated from ${options.schemaURI} by @universe/schema-codegen. Do not edit by hand. */\n/**\n * Generated from ${options.schemaURI} by @universe/schema-codegen.\n * Do not edit by hand.\n */`;
    const plan = yield* Effect.try({
      try: () => planFromJSONSchema(bundled, options.exportName, header),
      catch: (cause) =>
        new CodegenError({
          stage: "plan",
          message: `JSON Schema normalization failed: ${String(cause)}`,
          cause,
        }),
    }).pipe(
      Effect.flatMap((result) =>
        Effect.fromResult(result).pipe(
          Effect.mapError(
            (cause) =>
              new CodegenError({
                stage: "plan",
                message: `unsupported JSON Schema construct at ${cause.path} (${cause.keyword}): ${cause.message}`,
                cause,
              }),
          ),
        ),
      ),
    );
    const emitted = yield* emitSchemaPlan(plan);
    const formatted = yield* formatInMemory(options.targetPath, emitted);
    yield* lintInMemory(options.targetPath, formatted);
    yield* typeCheckInMemory(options.targetPath, formatted, options);
    return formatted;
  });

/**
 * Commit verified schema source atomically to `targetPath`, or verify it
 * matches the existing file byte-for-byte when `checkOnly` is true.
 * @param targetPath - Destination `.ts` file path.
 * @param code - Verified TypeScript source.
 * @param checkOnly - When true, fail if disk differs instead of writing.
 * @returns {@link CodegenResult} describing whether the file was written.
 */
export const writeOrCheckSchema = (
  targetPath: string,
  code: string,
  checkOnly: boolean,
): Effect.Effect<CodegenResult, CodegenError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const existing = yield* fs.readFileString(targetPath).pipe(
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed("")),
      Effect.mapError(
        (cause) =>
          new CodegenError({
            stage: "commit",
            message: `failed to read ${targetPath}: ${String(cause)}`,
            cause,
          }),
      ),
    );

    if (existing === code) return { targetPath, code, written: false };

    if (checkOnly)
      return yield* new CodegenError({
        stage: "commit",
        message: `${targetPath}: generated schema is out of date`,
      });

    yield* AtomicFile.write(targetPath, code).pipe(
      Effect.mapError(
        (cause) =>
          new CodegenError({
            stage: "commit",
            message: `failed to write ${targetPath}: ${String(cause)}`,
            cause,
          }),
      ),
    );
    return { targetPath, code, written: true };
  });
