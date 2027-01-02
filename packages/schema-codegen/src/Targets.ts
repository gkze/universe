/**
 * Declarative table of pinned upstream JSON Schema build inputs (`mise` `http:`
 * tools) and their generated `Effect` Schema targets.
 */
import { Effect, Path } from "effect";
import { ChildProcess } from "effect/process";
import type { ChildProcessSpawner } from "effect/process";
import { Run } from "effected/commands/Run";
import type { RunTextError } from "effected/commands/Run";

/** One pinned schema build input and its generated TypeScript output. */
export type SchemaTarget = {
  /** Pinned `mise` `http:` tool name (resolved with `mise where`). */
  readonly miseTool: string;
  /** Schema filename inside the tool's install directory. */
  readonly schemaFile: string;
  /** Repository-relative destination `.ts` file path. */
  readonly output: string;
  /** Root exported `Effect` Schema and type name. */
  readonly exportName: string;
};

/** Canonical repository schema targets synced by `universe schema-codegen sync`. */
export const schemaTargets: readonly SchemaTarget[] = [
  {
    miseTool: "http:codex-config-schema",
    schemaFile: "config.schema.json",
    output: "packages/appearance/src/CodexConfigSchema.ts",
    exportName: "CodexConfigSchema",
  },
  {
    miseTool: "http:starship-config-schema",
    schemaFile: "config-schema.json",
    output: "packages/starship/src/StarshipConfigSchema.ts",
    exportName: "StarshipConfigSchema",
  },
];

/**
 * Resolve the local path of a pinned `mise` schema input via `mise where`.
 * @param target - Target schema declaration.
 * @returns Absolute path to the pinned JSON Schema file.
 */
export const resolveSchemaInput = (
  target: SchemaTarget,
): Effect.Effect<string, RunTextError, Path.Path | ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const root = yield* Run.text(
      ChildProcess.make("mise", ["where", target.miseTool], {
        extendEnv: true,
        stdin: "ignore",
      }),
    );
    return path.join(root.trim(), target.schemaFile);
  });
