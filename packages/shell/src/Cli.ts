/**
 * Composable `effect/cli` command for `@universe/shell`.
 */
import { Command } from "effect/cli";
import { command as manPagesCommand } from "#ManPages";
import { command as zshCompletionsCommand } from "#ZshCompletions";

/**
 * Root `shell` command, mountable in `@universe/cli` or run standalone.
 */
export const command = Command.make("shell").pipe(
  Command.withDescription("Generate zsh completions and man pages for mise's tools"),
  Command.withSubcommands([zshCompletionsCommand, manPagesCommand]),
);
