/**
 * Composable `effect/cli` command for generating and verifying `Effect` Schemas
 * from pinned JSON Schema build inputs.
 */
import { Argument, Command, Flag } from "effect/cli";
import { CodegenError, generateSchemaModule, writeOrCheckSchema } from "#Pipeline";
import { Console, Effect, FileSystem, Layer, Path, Schema } from "effect";
import { resolveSchemaInput, schemaTargets } from "#Targets";
import { Hyperjump } from "@universe/hyperjump-effect";
import { Oxlint } from "@universe/oxlint-effect";
import type { SchemaObject } from "@universe/hyperjump-effect";
import { Tsrs } from "@universe/tsrs-effect";

const jsonIndent = 2;
const decodeJSON = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

const isSchemaObject = (value: unknown): value is SchemaObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const pipelineLayer = Layer.mergeAll(Hyperjump.layer, Oxlint.layer, Tsrs.layer);

const readSchemaObject = (inputPath: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const rawText = yield* fs.readFileString(inputPath);
    const parsed = yield* decodeJSON(rawText).pipe(
      Effect.mapError(
        (cause) =>
          new CodegenError({ stage: "hyperjump", message: `${inputPath}: invalid JSON`, cause }),
      ),
    );
    if (!isSchemaObject(parsed))
      return yield* new CodegenError({
        stage: "hyperjump",
        message: `${inputPath}: root JSON Schema must be an object`,
      });
    return parsed;
  });

type SyncRequest = {
  readonly inputPath: string;
  readonly targetPath: string;
  readonly name: string;
  readonly check: boolean;
};

const syncOne = ({ inputPath, targetPath, name, check }: SyncRequest) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const parsed = yield* readSchemaObject(inputPath);
    const schemaURI = `https://universe.local/${encodeURI(path.basename(inputPath))}`;
    const code = yield* generateSchemaModule(parsed, {
      exportName: name,
      targetPath,
      schemaURI,
    }).pipe(Effect.provide(pipelineLayer));
    return yield* writeOrCheckSchema(targetPath, code, check);
  });

const checkFlag = Flag.Boolean("check").pipe(
  Flag.withAlias("c"),
  Flag.withDefault(false),
  Flag.withDescription("Verify generated output matches disk without writing"),
);

const generateCommand = Command.make(
  "generate",
  {
    input: Argument.String("input").pipe(
      Argument.withDescription("Path to the pinned JSON Schema file"),
    ),
    output: Flag.String("output").pipe(
      Flag.withAlias("o"),
      Flag.withDescription("Destination TypeScript file path"),
    ),
    name: Flag.String("name").pipe(
      Flag.withAlias("n"),
      Flag.withDescription("Root exported Effect Schema and type name"),
    ),
    check: checkFlag,
  },
  Effect.fn("schemaCodegen.cli.generate")(function* ({ input, output, name, check }) {
    const path = yield* Path.Path;
    const result = yield* syncOne({
      inputPath: path.resolve(input),
      targetPath: path.resolve(output),
      name,
      check,
    });
    yield* Console.log(
      JSON.stringify(
        { targetPath: result.targetPath, written: result.written },
        undefined,
        jsonIndent,
      ),
    );
  }),
).pipe(Command.withDescription("Generate a verified Effect Schema module from a JSON Schema"));

const syncCommand = Command.make(
  "sync",
  { check: checkFlag },
  Effect.fn("schemaCodegen.cli.sync")(function* ({ check }) {
    const path = yield* Path.Path;
    const results = yield* Effect.forEach(schemaTargets, (target) =>
      Effect.gen(function* () {
        const inputPath = yield* resolveSchemaInput(target);
        const result = yield* syncOne({
          inputPath,
          targetPath: path.resolve(target.output),
          name: target.exportName,
          check,
        });
        return { targetPath: result.targetPath, written: result.written };
      }),
    );
    yield* Console.log(JSON.stringify(results, undefined, jsonIndent));
  }),
).pipe(Command.withDescription("Generate or verify every pinned repository schema target"));

/** Root `schema-codegen` CLI command. */
export const command = Command.make("schema-codegen").pipe(
  Command.withDescription("In-memory JSON Schema to Effect Schema AST codegen pipeline"),
  Command.withSubcommands([generateCommand, syncCommand]),
);
