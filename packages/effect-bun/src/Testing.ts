/** Effect tests under `bun test`, with Bun's platform services and a scope. */
import { Effect, FileSystem, Layer, Path, Ref, Sink, Stream } from "effect";
import type { PlatformError, Scope } from "effect";
import { BunServices } from "@effect/platform-bun";
import type { ChildProcess } from "effect/process";
import { ChildProcessSpawner } from "effect/process";
import { test } from "bun:test";

/** A recorded subprocess invocation from {@link fakeSpawner}. */
export type SpawnCall = {
  readonly argv: readonly [string, ...string[]];
  readonly options: ChildProcess.CommandOptions;
  readonly stdin?: string;
};

/** A canned response for a fake subprocess invocation. */
export type SpawnResponse = {
  readonly exitCode?: number;
  readonly stdout?: string;
  readonly stderr?: string;
};

const encodeStream = (text: string): Stream.Stream<Uint8Array, PlatformError.PlatformError> =>
  text.length > 0 ? Stream.encodeText(Stream.make(text)) : Stream.empty;

const extractArgv = (command: ChildProcess.StandardCommand): readonly [string, ...string[]] => [
  command.command,
  ...command.args.map((word) => (typeof word === "string" ? word : "<redacted>")),
];

const toHandle = (response: SpawnResponse): ChildProcessSpawner.ChildProcessHandle => {
  const stdout = encodeStream(response.stdout ?? "");
  const stderr = encodeStream(response.stderr ?? "");
  return ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(1),
    exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(response.exitCode ?? 0)),
    isRunning: Effect.succeed(false),
    kill: () => Effect.void,
    stdin: Sink.drain,
    stdout,
    stderr,
    all: Stream.concat(stdout, stderr),
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
    unref: Effect.succeed(Effect.void),
  });
};

const flattenPipeline = (command: ChildProcess.Command): readonly ChildProcess.StandardCommand[] =>
  command._tag === "StandardCommand"
    ? [command]
    : [...flattenPipeline(command.left), ...flattenPipeline(command.right)];

/**
 * Create an in-memory `ChildProcessSpawner` layer backed by a `Ref` of recorded
 * calls, so subprocess-driven Effects (including `ChildProcess.pipeTo`
 * pipelines) can be tested without spawning OS processes.
 */
export const fakeSpawner = Effect.fn("Testing.fakeSpawner")(function* (
  respond: (
    call: SpawnCall,
  ) => SpawnResponse | Effect.Effect<SpawnResponse, PlatformError.PlatformError>,
) {
  const recorded = yield* Ref.make<readonly SpawnCall[]>([]);
  const runStage = (
    stage: ChildProcess.StandardCommand,
    stdin: string | undefined,
  ): Effect.Effect<SpawnResponse, PlatformError.PlatformError> => {
    const call: SpawnCall =
      stdin === undefined
        ? { argv: extractArgv(stage), options: stage.options }
        : { argv: extractArgv(stage), options: stage.options, stdin };
    return Ref.update(recorded, (prev) => [...prev, call]).pipe(
      Effect.andThen(() => {
        const result = respond(call);
        return Effect.isEffect(result) ? result : Effect.succeed(result);
      }),
    );
  };
  const spawner = ChildProcessSpawner.make((command) =>
    Effect.reduce(
      flattenPipeline(command),
      (): SpawnResponse => ({}),
      (prev, stage) => runStage(stage, prev.stdout),
    ).pipe(Effect.map(toHandle)),
  );
  return {
    layer: Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner),
    calls: Ref.get(recorded),
  } as const;
});

/**
 * A test whose body is an Effect: it runs with Bun's services, and its scope
 * closes (removing {@link temporaryDirectory}) when it ends. A failure fails
 * the test.
 * @param name - The test's name.
 * @param body - Makes the test's Effect.
 */
export const effect = <Failure>(
  name: string,
  body: () => Effect.Effect<void, Failure, BunServices.BunServices | Scope.Scope>,
): void => {
  // oxlint-disable-next-line typescript/promise-function-async -- bun:test awaits the Promise Effect.runPromise returns; Effect code avoids async/await.
  test(name, () =>
    Effect.runPromise(body().pipe(Effect.scoped, Effect.provide(BunServices.layer))),
  );
};

/** A fresh directory (its real path), removed when the test ends. */
export const temporaryDirectory = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.makeTempDirectoryScoped().pipe(Effect.flatMap(fs.realPath));
});

/** Write `text` to `file`, creating its directory; returns `file`. */
export const writeFile = Effect.fn("Testing.writeFile")(function* (file: string, text: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(path.dirname(file), { recursive: true });
  yield* fs.writeFileString(file, text);
  return file;
});
