/**
 * Composable `effect/cli` command for `@universe/appearance`.
 */
import { Command } from "effect/cli";
import { command as editorThemeCommand } from "#EditorTheme";
import { command as ensureCommand } from "#Ensure";
import { command as flavorCommand } from "#Flavor";

/**
 * Root `appearance` command, mountable in `@universe/cli` or run standalone.
 */
export const command = Command.make("appearance").pipe(
  Command.withDescription("Appearance theme switching and editor themes"),
  Command.withSubcommands([flavorCommand, ensureCommand, editorThemeCommand]),
);
