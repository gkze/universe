/**
 * Composable `effect/cli` command for in-memory `tsrs` type-checking.
 */
import { Argument, Command, Flag } from "effect/cli";
import { Console, Effect, FileSystem, Option } from "effect";
import type { Diagnostic, DiagnosticCategory } from "#index";
import { Tsrs, TsrsError, checkText } from "#index";

const jsonIndent = 2;

/** Plain JSON representation of one {@link Diagnostic}. */
export type DiagnosticDTO = {
  readonly code: number;
  readonly category: DiagnosticCategory;
  readonly message: string;
  readonly file: string | null;
  readonly start: number | null;
  readonly length: number | null;
};

/**
 * Encode a normalized diagnostic as a plain JSON DTO.
 * @param diagnostic - Normalized diagnostic with `Option` fields.
 * @returns Plain JSON-serializable diagnostic.
 */
export const toDiagnosticDTO = (diagnostic: Diagnostic): DiagnosticDTO => ({
  code: diagnostic.code,
  category: diagnostic.category,
  message: diagnostic.message,
  file: Option.getOrNull(diagnostic.file),
  start: Option.getOrNull(diagnostic.start),
  length: Option.getOrNull(diagnostic.length),
});

const checkCommand = Command.make(
  "check",
  {
    file: Argument.String("file").pipe(
      Argument.withDescription("Path to the TypeScript file to check in memory"),
    ),
    project: Flag.String("project").pipe(
      Flag.withAlias("p"),
      Flag.optional,
      Flag.withDescription("Path to tsconfig.json"),
    ),
  },
  Effect.fn("tsrsEffect.cli.check")(function* ({ file, project }) {
    const fs = yield* FileSystem.FileSystem;
    const source = yield* fs.readFileString(file);
    const tsconfigPath = Option.getOrUndefined(project);
    const diagnostics = yield* checkText(
      file,
      source,
      tsconfigPath === undefined ? undefined : { tsconfigPath },
    ).pipe(Effect.provide(Tsrs.layer));
    yield* Console.log(
      JSON.stringify(
        diagnostics.map((diagnostic) => toDiagnosticDTO(diagnostic)),
        undefined,
        jsonIndent,
      ),
    );
    if (diagnostics.length > 0)
      yield* new TsrsError({
        message: `tsrs reported ${diagnostics.length} diagnostic(s) for ${file}`,
      });
  }),
).pipe(Command.withDescription("Type-check a TypeScript file in memory with tsrs"));

/** Root `tsrs-effect` CLI command. */
export const command = Command.make("tsrs-effect").pipe(
  Command.withDescription("In-memory TypeScript type-checking with oxc-project/tsrs"),
  Command.withSubcommands([checkCommand]),
);
