/**
 * A script is an `effect/cli` command run as the program: arguments are
 * parsed and validated by the command (usage errors and `--help` included),
 * Bun provides the platform services, and a failure sets the exit status.
 */
import { BunRuntime, BunServices } from "@effect/platform-bun";
import { Command } from "effect/cli";
import { Effect } from "effect";

/** Scripts aren't released; `--version` has nothing else to say. */
const version = "0.0.0";

/**
 * Run `command` as the program when `meta` is the entry point's
 * `import.meta`, so a script's module can also be imported (by its tests).
 * @param meta - The script module's `import.meta`.
 * @param command - The script, needing only the services Bun provides.
 */
export const main = <Name extends string, Input, Failure, ContextInput>(
  meta: ImportMeta,
  command: Command.Command<Name, Input, ContextInput, Failure, BunServices.BunServices>,
): void => {
  if (meta.main) {
    BunRuntime.runMain(command.pipe(Command.run({ version }), Effect.provide(BunServices.layer)));
  }
};
