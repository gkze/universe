import { Console, Effect, Path } from "effect";
import { Command } from "effect/cli";
import { build } from "#Build";

const target = (mode: "build" | "verify" | "qualify", description: string) =>
  Command.make(
    mode,
    {},
    Effect.fn(function* () {
      const path = yield* Path.Path;
      const result = yield* build(path.resolve("."), mode);
      yield* Console.log(JSON.stringify(result));
    }),
  ).pipe(Command.withDescription(description));

export const command = Command.make("oxlint-effect").pipe(
  Command.withDescription("Build and verify the Oxlint Effect native package"),
  Command.withSubcommands([
    target("build", "Regenerate the loader and declarations and install the tested addon"),
    target("verify", "Check generated file drift and install only the tested addon"),
    target("qualify", "Compare generated interfaces and diagnostics with a fresh Cargo build"),
  ]),
);
