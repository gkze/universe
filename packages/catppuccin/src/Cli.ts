/**
 * Composable `effect/cli` command for `@universe/catppuccin`.
 */
import { Command } from "effect/cli";
import { command as editorThemeCommand } from "#EditorTheme";
import { command as flavorCommand } from "#Flavor";

/**
 * Root `catppuccin` command, mountable in `@universe/cli` or run standalone.
 */
export const command = Command.make("catppuccin").pipe(
  Command.withDescription("Catppuccin flavor switching and editor themes"),
  Command.withSubcommands([flavorCommand, editorThemeCommand]),
);
