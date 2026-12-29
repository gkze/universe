/**
 * Expose Isomer to Bin and the Universe CLI. Send build requests to Client
 * and bounded stdin to Frame. Loading the CLI must work before generation.
 */
import { Argument, Command, Flag } from "effect/cli";
import { Clock, Console, Effect, Option, Stdio, Stream } from "effect";
import { evaluate } from "#Client";

const rules = Command.make(
  "evaluate",
  { root: Argument.String("root").pipe(Argument.optional) },
  ({ root }) =>
    Effect.gen(function* () {
      // Keep generation usable with both generated modules absent.
      // oxlint-disable-next-line typescript/promise-function-async -- Effect owns the dynamic import.
      const { evaluateFrame, frameLimit } = yield* Effect.promise(() => import("#Frame"));
      const limit = yield* frameLimit;
      const { stdin } = yield* Stdio.Stdio;
      const buffer = new Uint8Array(limit + 1);
      const length = yield* stdin.pipe(
        Stream.scan(
          () => 0,
          (offset, chunk) => {
            const part = chunk.subarray(0, buffer.length - offset);
            buffer.set(part, offset);
            return offset + part.length;
          },
        ),
        Stream.takeUntil((offset) => offset > limit),
        Stream.runLast,
        Effect.map(Option.getOrElse(() => 0)),
      );
      yield* Console.log(
        yield* evaluateFrame(buffer.subarray(0, length), Option.getOrUndefined(root)),
      );
    }),
).pipe(
  Command.withDescription("Evaluate JSON from stdin, optionally using the shared coordinator"),
);

const generation = (name: "build" | "schema", description: string) =>
  Command.make(
    name,
    {
      check: Flag.Boolean("check").pipe(Flag.withAlias("c"), Flag.withDefault(false)),
      fresh: Flag.Boolean("fresh").pipe(Flag.withAlias("f"), Flag.withDefault(false)),
      metrics: Flag.Boolean("metrics").pipe(Flag.withAlias("m"), Flag.withDefault(false)),
    },
    ({ check, fresh, metrics }) =>
      Effect.gen(function* () {
        const start = yield* Clock.currentTimeNanos;
        const result = yield* evaluate({
          target: name === "build" ? "build" : "bindings",
          check,
          fresh,
        }).pipe(
          Effect.tapErrorTag("CommandFailedError", (error) =>
            error.stderr === undefined ? Effect.void : Console.error(error.stderr),
          ),
        );
        if (metrics) {
          const elapsedNs = Number((yield* Clock.currentTimeNanos) - start);
          yield* Console.log(JSON.stringify({ ...result, elapsedNs }));
        }
      }),
  ).pipe(Command.withDescription(description));

const build = generation(
  "build",
  "Build the native prerequisites and generate or check both modules",
);
const schema = generation(
  "schema",
  "Generate or check both modules against an existing native build",
);

export const command = Command.make("isomer").pipe(Command.withSubcommands([rules, build, schema]));
