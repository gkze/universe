import { Command, Flag } from "effect/cli";
import { Console, Effect, Path } from "effect";
import { buildSdk } from "#Sdk";
import { verifySdk } from "#SdkVerify";

const flags = {
  spec: Flag.String("spec").pipe(
    Flag.withAlias("i"),
    Flag.withDescription("Local copy of the pinned OpenAPI contract"),
  ),
};
const options = Effect.fn("antfly.options")(function* ({ spec }: { readonly spec: string }) {
  const path = yield* Path.Path;
  return { workspace: path.resolve("."), spec: path.resolve(spec) };
});
const sdk = Command.make(
  "sdk",
  {
    ...flags,
    output: Flag.String("output").pipe(
      Flag.withAlias("o"),
      Flag.withDescription("Fresh absolute SDK directory"),
    ),
  },
  Effect.fn(function* ({ output, ...args }) {
    const target = buildSdk({ ...(yield* options(args)), output });
    yield* Console.log(JSON.stringify(yield* target));
  }),
).pipe(
  Command.withDescription("Build and verify the generated Blood SDK with offline dependencies"),
);

const verify = Command.make(
  "verify-sdk",
  flags,
  Effect.fn(function* (args) {
    const target = verifySdk(yield* options(args));
    yield* Console.log(JSON.stringify(yield* target));
  }),
).pipe(
  Command.withDescription(
    "Exercise the live contract, an isolated SDK consumer and clean mutation references",
  ),
);

export const command = Command.make("antfly").pipe(Command.withSubcommands([sdk, verify]));
