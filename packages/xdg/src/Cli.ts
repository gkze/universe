/**
 * Composable `effect/cli` command for `@universe/xdg`.
 */
import { Config, Effect } from "effect";
import { Command } from "effect/cli";
import { run } from "#Guard";

const guardCommand = Command.make(
  "guard",
  {},
  Effect.fn(function* () {
    yield* run(yield* Config.String("HOME"));
  }),
).pipe(Command.withDescription("Warn about undeclared entries in $HOME and ~/.local/bin"));

/**
 * Root `xdg` command, mountable in `@universe/cli` or run standalone.
 */
export const command = Command.make("xdg").pipe(
  Command.withDescription("Keep $HOME and ~/.local/bin free of undeclared entries"),
  Command.withSubcommands([guardCommand]),
);
