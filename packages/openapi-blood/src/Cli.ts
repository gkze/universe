import { Command, Flag } from "effect/cli";
import { Console, Effect, Path } from "effect";
import { buildGenerator } from "#Generator";
import { verifyGenerator } from "#Verify";

const build = Command.make(
  "build",
  {
    output: Flag.String("output").pipe(
      Flag.withAlias("o"),
      Flag.withDescription("Fresh package directory"),
    ),
  },
  Effect.fn(function* ({ output }) {
    const path = yield* Path.Path;
    const target = buildGenerator({ workspace: path.resolve("."), output: path.resolve(output) });
    yield* Console.log(JSON.stringify(yield* target));
  }, Effect.scoped),
).pipe(Command.withDescription("Build the locked OpenAPI Blood generator"));

const verify = Command.make(
  "verify",
  {},
  Effect.fn(function* () {
    const trial = verifyGenerator({ workspace: (yield* Path.Path).resolve(".") });
    yield* Console.log(JSON.stringify(yield* trial));
  }),
).pipe(
  Command.withDescription(
    "Reproduce the packaged executable and compare behavior with a full workspace build",
  ),
);

export const command = Command.make("openapi-blood").pipe(Command.withSubcommands([build, verify]));
