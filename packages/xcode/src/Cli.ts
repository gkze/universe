/**
 * Composable `effect/cli` command for `@universe/xcode`.
 */
import { Command } from "effect/cli";
import { command as setupCommand } from "#Xcode";

/**
 * Root `xcode` command, mountable in `@universe/cli` or run standalone.
 */
export const command = Command.make("xcode").pipe(
  Command.withDescription("Finish Xcode's setup for command-line builds"),
  Command.withSubcommands([setupCommand]),
);
