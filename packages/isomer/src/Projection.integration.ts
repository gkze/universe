/**
 * Exercise the binding stream between Projection and the scoped engine.
 * Check publication under write restrictions and substitute broken replies.
 * Release the worker and scratch files on failure and interruption.
 */
import * as Testing from "effected/bun/testing";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { Deferred, Effect, Fiber, FileSystem, Schema, Stream } from "effect";
import { ProjectionFrame, ProjectionSession } from "#Schema";
import type { Emission } from "@universe/blood-effect/Generate";
import type { Projection } from "#Schema";
import { Run } from "effected/commands/Run";
import { TestClock } from "effect/testing";
import { expect } from "bun:test";
import { frameLimit } from "#Frame";
import { projections } from "#Projection";

const request = {
  command: ["schema"],
  input: JSON.stringify([
    {
      name: "Sample",
      path: "test.Sample",
      fields: [{ name: "ok", ty: "Bool", depth: 0 }],
      variants: [],
    },
  ]),
} as const;
const requests = [request, request];
const generation = `${import.meta.dir}/../.build/current`;
const session = (root: string) => projections(generation, root);

const workspace = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.realPath(yield* Testing.temporaryDirectory);
  const scratch = fs
    .readDirectory(root)
    .pipe(Effect.map((entries) => entries.filter((name) => name.startsWith("worker-"))));
  return { root, scratch };
});

// Constrain writes on a real miss. A read-only cache hit alone cannot
// establish that the worker can publish without a global temporary directory.
Testing.effect("a cold worker publishes with writes confined to its private store", () =>
  Effect.gen(function* () {
    const { root, scratch } = yield* workspace;
    const live = yield* ChildProcessSpawner.ChildProcessSpawner;
    const restrict = ChildProcess.prefix("/usr/bin/sandbox-exec", [
      "-D",
      `STORE=${root}`,
      "-p",
      '(version 1)(allow default)(deny file-write*)(allow file-write* (subpath (param "STORE")) (literal "/dev/null"))',
    ]);
    const spawner = ChildProcessSpawner.make((command) => live.spawn(restrict(command)));
    const emit = session(root).pipe(
      Effect.flatMap((worker) => worker.emit([request])),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.scoped,
    );
    expect(yield* emit).toMatchObject([{ reused: false }]);
    expect(yield* scratch).toEqual([]);
    expect(yield* emit).toMatchObject([{ reused: true }]);
    expect(yield* scratch).toEqual([]);
  }),
);

const substitute = Effect.fn(function* (
  stdout: Stream.Stream<Uint8Array>,
  status: number,
  batch: readonly Emission[] = requests,
) {
  const live = yield* ChildProcessSpawner.ChildProcessSpawner;
  const { root, scratch } = yield* workspace;
  const started = yield* Deferred.make<ChildProcessSpawner.ChildProcessHandle>();
  const spawner = ChildProcessSpawner.make((command) => {
    // A direct fallback still needs the real emitter and its exit status.
    if (command._tag !== "StandardCommand" || !command.command.endsWith("/engine")) {
      return live.spawn(command);
    }
    return live.spawn(command).pipe(
      Effect.tap((child) => Deferred.succeed(started, child)),
      Effect.map((child) =>
        ChildProcessSpawner.makeHandle({
          ...child,
          stdout,
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(status)),
        }),
      ),
    );
  });
  return {
    started: Deferred.await(started),
    scratch,
    run: session(root).pipe(
      Effect.flatMap((worker) => worker.emit(batch)),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.scoped,
    ),
  };
});

const frame = (index: number) =>
  JSON.stringify({
    index,
    reply: { Success: { source: "source", reused: true } },
  } satisfies typeof ProjectionFrame.Type);
const greeting = (limit: number) =>
  JSON.stringify({ declarations: "[]", limit } satisfies typeof ProjectionSession.Type);
const envelope = {
  arguments: request.command,
  input: request.input,
} satisfies typeof Projection.Type;
const limit = new TextEncoder().encode(JSON.stringify(envelope)).length + 1;
const first = `${greeting(limit)}\n${frame(0)}\n`;
const both = `${first}${frame(1)}\n`;
const complete = `${both}\n`;
const output = (text: string) => Stream.make(new TextEncoder().encode(text));

Testing.effect("the engine enforces its advertised limit and drains only the oversized line", () =>
  Effect.gen(function* () {
    const { root } = yield* workspace;
    const size = yield* frameLimit;
    const line = JSON.stringify(envelope);
    const last = line.padEnd(size - 1);
    const args = ["bindings", root, `${generation}/blood-effect`];
    const child = ChildProcess.make(`${generation}/engine`, args, {
      stdin: output(`${last} \n${last}\n${line}\n`),
    });
    const [start, ...replies] = (yield* Run.text(child)).split("\n");
    expect(
      yield* Schema.decodeUnknownEffect(Schema.fromJsonString(ProjectionSession))(start),
    ).toMatchObject({ limit: size });
    const decode = Schema.decodeEffect(Schema.fromJsonString(ProjectionFrame));
    expect(yield* Effect.forEach(replies, (reply) => decode(reply))).toMatchObject([
      { index: 0, reply: { Failure: { error: "Limit" } } },
      { index: 1, reply: { Success: { reused: false } } },
      { index: 2, reply: { Success: { reused: true } } },
    ]);
  }),
);

Testing.effect("only requests below the advertised byte limit consume a reply index", () =>
  Effect.gen(function* () {
    const exact = { ...request, input: ` ${request.input}` };
    const escaped = { ...request, input: `\n${request.input}` };
    const trial = yield* substitute(output(complete), 0, [request, exact, escaped, request]);
    const replies = yield* trial.run;
    expect(replies.map(({ reused }) => reused)).toEqual([true, false, false, true]);
    expect(replies[1]?.source).toContain("Sample");
    expect(replies[2]).toEqual(replies[1]);
  }),
);

Testing.effect("invalid session limits cannot select a direct fallback", () =>
  Effect.gen(function* () {
    const negative = -1;
    const fractional = 0.5;
    for (const start of ["[]", greeting(0), greeting(negative), greeting(fractional)]) {
      const trial = yield* substitute(output(`${start}\n\n`), 0);
      expect((yield* Effect.flip(trial.run)).message).toContain("mise run isomer:build");
      expect(yield* trial.scratch).toEqual([]);
    }
  }),
);

Testing.effect("a failed direct fallback leaves the next request cold", () =>
  Effect.gen(function* () {
    const { root } = yield* workspace;
    const large = { ...request, input: "x".repeat(yield* frameLimit) };
    const emit = (batch: readonly Emission[]) =>
      session(root).pipe(
        Effect.flatMap((worker) => worker.emit(batch)),
        Effect.scoped,
      );
    expect((yield* Effect.flip(emit([large, request])))._tag).toBe("InvalidExport");
    expect(yield* emit([request])).toMatchObject([{ reused: false }]);
  }),
);

Testing.effect("only ordered complete binding replies and a clean exit can supply source", () =>
  Effect.gen(function* () {
    const valid = yield* substitute(output(complete), 0);
    expect(yield* valid.run).toHaveLength(requests.length);
    for (const text of [
      first,
      both.trimEnd(),
      both,
      `${first}${frame(0)}\n\n`,
      `${complete}extra\n`,
    ]) {
      const invalid = yield* substitute(output(text), 0);
      expect((yield* Effect.flip(invalid.run))._tag).toBe("InvalidExport");
    }
    const failed = yield* substitute(output(complete), 1);
    expect((yield* Effect.flip(failed.run)).message).toContain("exit");
    expect(yield* failed.scratch).toEqual([]);
  }),
);

Testing.effect("an engine without the binding command explains how to rebuild", () =>
  Effect.gen(function* () {
    const unsupported = 2;
    const old = yield* substitute(Stream.empty, unsupported);
    expect((yield* Effect.flip(old.run)).message).toContain("mise run isomer:build");
  }),
);

Testing.effect("interrupting a silent binding worker releases its process", () =>
  Effect.gen(function* () {
    const silent = yield* substitute(Stream.never, 0);
    const fiber = yield* Effect.forkScoped(silent.run);
    const child = yield* silent.started;
    expect(yield* silent.scratch).toHaveLength(1);
    yield* Fiber.interrupt(fiber);
    expect(yield* silent.scratch).toEqual([]);
    expect(yield* child.isRunning).toBe(false);
  }).pipe(Effect.timeout("5 seconds"), Effect.scoped),
);

Testing.effect("a missing reply times out and releases the worker without interruption", () =>
  Effect.gen(function* () {
    const waiting = yield* Deferred.make<boolean>();
    const stalled = Stream.fromEffect(
      Deferred.succeed(waiting, true).pipe(Effect.andThen(Effect.never)),
    );
    const silent = yield* substitute(Stream.concat(output(first), stalled), 0);
    const result = yield* Effect.forkScoped(Effect.flip(silent.run));
    yield* Deferred.await(waiting);
    yield* TestClock.adjust("31 seconds");
    expect((yield* Fiber.join(result)).message).toContain("Timeout");
    expect(yield* (yield* silent.started).isRunning).toBe(false);
    expect(yield* silent.scratch).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(TestClock.layer()), Effect.timeout("5 seconds")),
);
