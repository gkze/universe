/**
 * Exercise real coordinator processes through the development client. Verify
 * that concurrent callers share an owner and recover after interruption.
 */
import * as Testing from "effected/bun/testing";
import { Data, Deferred, Effect, Exit, Fiber, FileSystem, Path, Schedule, Schema } from "effect";
import { claim, tryClaim } from "#Generation";
import { ChildProcess } from "effect/process";
import { OwnerReply } from "#Schema";
import { Run } from "effected/commands/Run";
import { encodeRequest } from "#Protocol";
import { evaluate } from "#Client";
import { expect } from "bun:test";

const decodeOwner = Schema.decodeEffect(Schema.fromJsonString(OwnerReply), {
  onExcessProperty: "error",
});

class PeerError extends Data.TaggedError("PeerError")<{ readonly cause: unknown }> {}
const peerError = (cause: unknown) => new PeerError({ cause });
const flag = { Flag: { slot: 0 } };
const request = {
  goal: 0,
  rules: [flag],
  inputs: [{ input: { Flag: { value: true } }, tracked: true }],
};
const opposite = { ...request, goal: 1, rules: [flag, { Negate: { child: 0 } }] };

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ directory: "/tmp" }));
  const engine = (yield* Path.Path).resolve(import.meta.dir, "../.build/current/engine");
  const socket = `${root}/coordinator.sock`;
  const serve = ChildProcess.make(engine, ["serve", root], {
    stdin: "ignore",
    killSignal: "SIGKILL",
  });
  const owner = yield* serve;
  yield* fs
    .exists(socket)
    .pipe(Effect.repeat({ until: (exists) => exists, schedule: Schedule.spaced("10 millis") }));
  const payload = yield* encodeRequest(request);
  const client = evaluate({ target: "rules", request, root });
  return { owner, serve, client, socket, payload, fs, root };
});

const signalOwner = (pid: number, signal: "-STOP" | "-CONT") =>
  Effect.gen(function* () {
    const handle = yield* ChildProcess.make("/bin/kill", [signal, String(pid)]);
    expect(Number(yield* handle.exitCode)).toBe(0);
  });

// A completed write and shutdown(2) while the owner is stopped is an
// admission barrier. Neither scheduler luck nor a fixed sleep defines a wave.
const subscribe = Effect.fn("isomer.subscribe")(function* (unix: string, line: string) {
  const reply = yield* Deferred.make<string, PeerError>();
  const chunks: Uint8Array[] = [];
  const socket = yield* Effect.acquireRelease(
    Effect.tryPromise({
      // oxlint-disable-next-line typescript/promise-function-async -- Effect consumes the native socket promise directly.
      try: () =>
        Bun.connect({
          unix,
          socket: {
            data: (_peer, bytes) => {
              chunks.push(new Uint8Array(bytes));
            },
            error: (_peer, cause) => {
              Deferred.doneUnsafe(reply, Effect.fail(peerError(cause)));
            },
            close: () => {
              const text = new TextDecoder().decode(Buffer.concat(chunks));
              Deferred.doneUnsafe(reply, Effect.succeed(text));
            },
          },
        }),
      catch: peerError,
    }),
    (peer) =>
      Effect.sync(() => {
        peer.terminate();
      }),
  );
  const bytes = new TextEncoder().encode(`${line}\n`);
  expect(socket.write(bytes)).toBe(bytes.length);
  socket.flush();
  socket.shutdown();
  return {
    socket,
    response: Deferred.await(reply).pipe(
      Effect.flatMap(decodeOwner),
      Effect.map((owner) => owner.reply),
    ),
  };
});

const wave = Effect.fn("isomer.wave")(function* (trial: Effect.Success<typeof fixture>) {
  const status = ChildProcess.make("/bin/ps", ["-o", "state=", "-p", String(trial.owner.pid)]);
  const state = yield* Run.text(status);
  expect(state.trim().startsWith("T")).toBe(true);
  const cancelled = yield* subscribe(trial.socket, trial.payload);
  const peers = yield* Effect.forEach(Array.from({ length: 4 }), () =>
    subscribe(trial.socket, trial.payload),
  );
  const different = yield* subscribe(trial.socket, yield* encodeRequest(opposite));
  cancelled.socket.terminate();
  return { peers, different };
});

Testing.effect("a cancelled peer cannot split a cold wave or merge different requests", () =>
  Effect.gen(function* () {
    const trial = yield* fixture;
    const { peers, different } = yield* Effect.acquireUseRelease(
      signalOwner(trial.owner.pid, "-STOP"),
      () => wave(trial),
      () => signalOwner(trial.owner.pid, "-CONT").pipe(Effect.orDie),
    );
    for (const peer of peers) {
      expect(yield* peer.response).toMatchObject({
        Success: {
          evaluation: { answer: true },
          reused: 0,
        },
      });
    }
    expect(yield* different.response).toMatchObject({ Success: { evaluation: { answer: false } } });
    const warm = yield* trial.client;
    expect(warm).toMatchObject({ evaluation: { answer: true }, reused: 1 });
  }).pipe(Effect.timeout("15 seconds"), Effect.scoped),
);

Testing.effect(
  "a second owner cannot replace the socket and crash recovery preserves acknowledged work",
  () =>
    Effect.gen(function* () {
      const trial = yield* fixture;
      const contender = yield* trial.serve;
      expect(Number(yield* contender.exitCode)).not.toBe(0);
      const cold = yield* trial.client;
      expect(cold).toMatchObject({ reused: 0 });
      yield* trial.owner.kill({ killSignal: "SIGKILL" });
      expect(yield* trial.owner.exitStatus).toEqual({ _tag: "Signaled", signal: "SIGKILL" });
      const warm = yield* trial.client;
      expect(warm).toMatchObject({ reused: 1 });
      yield* trial.fs
        .exists(trial.socket)
        .pipe(
          Effect.repeat({ until: (exists) => !exists, schedule: Schedule.spaced("50 millis") }),
        );
    }).pipe(Effect.timeout("15 seconds"), Effect.scoped),
);

Testing.effect(
  "interrupting an admitted client leaves the coordinator and other callers usable",
  () =>
    Effect.gen(function* () {
      const trial = yield* fixture;
      yield* Effect.acquireUseRelease(
        signalOwner(trial.owner.pid, "-STOP"),
        () =>
          Effect.gen(function* () {
            const caller = yield* Effect.forkChild(trial.client);
            // Only a real client creates this file, before the exchange. The
            // stopped owner cannot have completed that exchange yet.
            yield* trial.fs
              .exists(`${trial.root}/startup.lock`)
              .pipe(Effect.repeat({ until: Boolean, schedule: Schedule.spaced("10 millis") }));
            yield* Fiber.interrupt(caller);
            expect(Exit.hasInterrupts(yield* Fiber.await(caller))).toBe(true);
            // Cancellation releases the waiter, but the native worker is still
            // using this generation until the owner can complete the exchange.
            const writer = tryClaim(`${import.meta.dir}/../.build`, "exclusive");
            expect(yield* Effect.flip(writer)).toMatchObject({ cause: { code: "EAGAIN" } });
          }).pipe(Effect.timeout("3 seconds")),
        () => signalOwner(trial.owner.pid, "-CONT").pipe(Effect.orDie),
      );
      expect((yield* trial.client).evaluation.answer).toBe(true);
      expect((yield* trial.client).reused).toBe(1);
      // The cancelled reader must also release ownership after native exit.
      yield* claim(`${import.meta.dir}/../.build`, "exclusive");
    }).pipe(Effect.timeout("15 seconds"), Effect.scoped),
);
