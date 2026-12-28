/**
 * Composable `effect/cli` command for `@universe/rex`.
 */
import { Command } from "effect/cli";
import { command as themesCommand } from "#Themes";
import { command as typesCommand } from "#Types";

/**
 * Root `rex` command, mountable in `@universe/cli` or run standalone.
 */
export const command = Command.make("rex").pipe(
  Command.withDescription("Rex terminal themes and Lua binding generation"),
  Command.withSubcommands([themesCommand, typesCommand]),
);
