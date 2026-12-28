/**
 * Composable `effect/cli` command for `@universe/macos-desktop`.
 */
import { Command } from "effect/cli";
import { command as hostnameCommand } from "#Hostname";
import { command as powerCommand } from "#Power";

/**
 * Root `macos-desktop` command, mountable in `@universe/cli` or run standalone.
 */
export const command = Command.make("macos-desktop").pipe(
  Command.withDescription("Name this Mac and apply its power settings"),
  Command.withSubcommands([hostnameCommand, powerCommand]),
);
