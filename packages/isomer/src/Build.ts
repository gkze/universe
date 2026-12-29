/**
 * Own the build and bindings goals that Client dispatches. Run the Blood
 * bootstrap under Generation’s lock and activate its products only after
 * Bindings validates the matching modules. Neither module is needed to start.
 */
import { Clock, Effect, FileSystem, Path, Schema } from "effect";
import { OwnershipError, claim } from "#Generation";
import { AtomicFile } from "effected/files/AtomicFile";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { bindings } from "#Bindings";

// The standalone driver's report must decode even before generation.
const report = Schema.fromJsonString(
  Schema.Struct({
    cargo_ns: Schema.Int,
    cargo_shared: Schema.Boolean,
    emitter_fresh: Schema.Boolean,
    turso_fresh: Schema.Boolean,
    discovery_ns: Schema.Int,
    excluded_tests: Schema.Int,
    blood_reused: Schema.Boolean,
  }),
);

const compile = Effect.fn("Isomer.compile")(function* (
  { slot, next }: { readonly slot: string; readonly next: string },
  mode: "fresh" | "reuse" | "overlap",
  check: boolean,
) {
  const cwd = (yield* Path.Path).resolve(import.meta.dir, "../../..");
  const start = yield* Clock.currentTimeNanos;
  const output = yield* Run.text(
    ChildProcess.make(
      "blood",
      [
        "run",
        "--release",
        "packages/isomer/src/bootstrap.blood",
        "--",
        slot,
        next,
        mode,
        check ? "check" : "write",
      ],
      {
        cwd,
        // Turso otherwise embeds the checkout revision or the wall clock.
        env: { MACOSX_DEPLOYMENT_TARGET: "15.0", SOURCE_DATE_EPOCH: "0" },
        extendEnv: true,
        stdin: "ignore",
      },
    ),
  );
  const nativeNs = Number((yield* Clock.currentTimeNanos) - start);
  const metrics = yield* Schema.decodeEffect(report)(output);
  return {
    nativeNs,
    cargoNs: metrics.cargo_ns,
    cargoShared: metrics.cargo_shared,
    emitterFresh: metrics.emitter_fresh,
    tursoFresh: metrics.turso_fresh,
    discoveryNs: metrics.discovery_ns,
    excludedTests: metrics.excluded_tests,
    bloodReused: metrics.blood_reused,
  };
});

const inactive = Effect.fn("Isomer.inactive")(function* (current: string) {
  const fs = yield* FileSystem.FileSystem;
  const prior = yield* fs.readLink(current).pipe(
    Effect.catchIf(
      (error) => error.reason._tag === "NotFound",
      () => Effect.void,
    ),
  );
  if (prior !== undefined && prior !== "a" && prior !== "b") {
    return yield* new OwnershipError({ cause: "Unknown active Isomer directory" });
  }
  return prior === "a" ? "b" : "a";
});

// Observe the completion before queuing. A completion that was already
// present cannot answer a later request, even a millisecond later.
const completion = Effect.fn("Isomer.completion")(function* (build: string) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.readFileString(`${build}/cargo-completed`).pipe(
    Effect.catchIf(
      (error) => error.reason._tag === "NotFound",
      () => Effect.succeed(""),
    ),
  );
});

const claimWriter = Effect.fn("Isomer.claimWriter")(function* (build: string, fresh: boolean) {
  const before = fresh ? undefined : yield* completion(build);
  yield* claim(build, "exclusive");
  if (before === undefined) {
    return "fresh" as const;
  }
  const after = yield* completion(build);
  return after !== "" && after !== before ? ("overlap" as const) : ("reuse" as const);
});

// Only the live owner can publish a completion. A native writer that
// outlives its caller can leave a private proposal but cannot grant a hit.
const publishCompletion = Effect.fn("Isomer.publishCompletion")(function* (
  build: string,
  temp: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const proposals = yield* fs.readDirectory(temp);
  if (proposals.includes("next.cargo")) {
    yield* fs.rename(`${temp}/next.cargo`, `${build}/cargo-completed`);
  }
  // Commit all receipts together. A missing acknowledgement forces
  // the next writer to discard the interrupted attempt's evidence.
  yield* fs.remove(`${build}/unconfirmed`);
  return proposals.includes("next");
});

const stage = Effect.fn("Isomer.stage")(function* (build: string, { fresh, check }: BuildGoal) {
  const fs = yield* FileSystem.FileSystem;
  const mode = yield* claimWriter(build, fresh);
  const current = `${build}/current`;
  const temp = yield* fs.makeTempDirectoryScoped({ directory: build });
  const next = `${temp}/next`;
  const slot = yield* inactive(current);
  // A child that starts after this request has been superseded must
  // never write into a slot selected by an earlier parent.
  yield* AtomicFile.write(`${build}/request`, next);
  const metrics = yield* Effect.uninterruptible(compile({ slot, next }, mode, check));
  const changed = yield* publishCompletion(build, temp);
  return {
    directory: changed ? `${build}/${slot}` : current,
    activate: changed ? fs.rename(next, current) : Effect.void,
    changed,
    metrics,
  };
});

export type BuildGoal = { readonly target: "bindings" | "build" } & Parameters<typeof bindings>[0];

export const buildGoal = Effect.fn("Isomer.build")(function* (goal: BuildGoal) {
  const build = (yield* Path.Path).resolve(import.meta.dir, "../.build");
  yield* (yield* FileSystem.FileSystem).makeDirectory(build, { recursive: true });
  if (goal.target === "bindings") {
    yield* claim(build, goal.check ? "shared" : "exclusive");
    return yield* bindings(goal, build, `${build}/current`);
  }
  const candidate = yield* stage(build, goal);
  const result = yield* bindings(goal, build, candidate.directory);
  yield* candidate.activate;
  return { ...result, ...candidate.metrics, activated: candidate.changed };
}, Effect.scoped);
