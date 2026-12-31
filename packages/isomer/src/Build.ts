/**
 * Handle trusted bootstrap requests from the provider CLI. Run the Blood
 * bootstrap under Generation’s lock and activate its products only after
 * Bindings validates the matching modules. Neither module is needed to start.
 */
import { Clock, Config, ConfigProvider, Effect, FileSystem, Option, Path, Schema } from "effect";
import { OwnershipError, claim } from "#Generation";
import { cargoLinkerArgs, currentHostPlatform } from "#Platform";
import { AtomicFile } from "effected/files/AtomicFile";
import type { Bootstrap } from "#Bootstrap";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { bindings } from "#Bindings";

// Turso otherwise embeds the checkout revision or the wall clock.
// Only Darwin needs an explicit deployment target for reproducible output.
const reproducible = (os: "darwin" | "linux") =>
  os === "darwin"
    ? ({ MACOSX_DEPLOYMENT_TARGET: "15.0", SOURCE_DATE_EPOCH: "0" } as const)
    : ({ SOURCE_DATE_EPOCH: "0" } as const);

const cargoRoot = Effect.fn("Isomer.cargoRoot")(function* (
  provider: ConfigProvider.ConfigProvider,
) {
  return yield* Config.String("CARGO_HOME")
    .pipe(
      Config.orElse(() =>
        Config.String("HOME").pipe(Config.map((home) => (home === "" ? "" : `${home}/.cargo`))),
      ),
      Config.withDefault(""),
    )
    .parse(provider);
});

const remapFlags = (path: Path.Path, root: string): readonly string[] =>
  ["registry/src", "git/checkouts"].map(
    (source) => `--remap-path-prefix=${path.join(root, source)}=/cargo/${source}`,
  );

// Rust embeds dependency paths in panic locations. Add defaults at Cargo's
// build.rustflags level so configured target flags still take precedence.
// Never split a path into extra compiler arguments or replace caller flags.
export const cargoEnvironment = Effect.fn("Isomer.cargoEnvironment")(function* (
  provider: ConfigProvider.ConfigProvider = ConfigProvider.fromEnv({ preserveEmptyStrings: true }),
) {
  const spec = yield* currentHostPlatform;
  const fixed = reproducible(spec.os);
  const flags = yield* Config.option(Config.String("CARGO_BUILD_RUSTFLAGS")).parse(provider);
  if (Option.isSome(flags)) {
    return fixed;
  }
  const root = yield* cargoRoot(provider);
  const path = yield* Path.Path;
  if (!path.isAbsolute(root) || /\s/u.test(root) || root.includes("\u001F")) {
    return fixed;
  }
  // Omit debug paths at link time with each host linker's strip flag while
  // retaining the release image (the Darwin linker derives its UUID first).
  return {
    ...fixed,
    CARGO_BUILD_RUSTFLAGS: [...remapFlags(path, root), ...cargoLinkerArgs(spec)].join(" "),
  };
});

// The standalone driver's report must decode even before generation.
const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const report = Schema.fromJsonString(
  Schema.Struct({
    launches: Schema.Struct({
      bundle: count,
      cargo_build: count,
      cargo_clean: count,
      imports: count,
      blood_fetch: count,
      blood_build: count,
    }),
    cargo_rebuilt: count,
    cargo_ns: Schema.Int,
    cargo_shared: Schema.Boolean,
    emitter_fresh: Schema.Boolean,
    turso_fresh: Schema.Boolean,
    discovery_ns: Schema.Int,
    excluded_tests: Schema.Int,
    imports_ns: Schema.Int,
    imports_reused: Schema.Array(Schema.String),
    library_reused: Schema.Boolean,
    engine_reused: Schema.Boolean,
    blood_restored: Schema.Boolean,
  }),
);

const nativeLaunches = (counts: typeof report.Type.launches) => ({
  bootstrap: 1,
  bundle: counts.bundle,
  cargoBuild: counts.cargo_build,
  cargoClean: counts.cargo_clean,
  imports: counts.imports,
  bloodFetch: counts.blood_fetch,
  bloodBuild: counts.blood_build,
});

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
        env: yield* cargoEnvironment(),
        extendEnv: true,
        stdin: "ignore",
      },
    ),
  );
  const nativeNs = Number((yield* Clock.currentTimeNanos) - start);
  const metrics = yield* Schema.decodeEffect(report)(output);
  return {
    nativeNs,
    nativeLaunches: nativeLaunches(metrics.launches),
    cargoRebuilt: metrics.cargo_rebuilt,
    cargoNs: metrics.cargo_ns,
    cargoShared: metrics.cargo_shared,
    emitterFresh: metrics.emitter_fresh,
    tursoFresh: metrics.turso_fresh,
    discoveryNs: metrics.discovery_ns,
    excludedTests: metrics.excluded_tests,
    importsNs: metrics.imports_ns,
    importsReused: metrics.imports_reused,
    libraryReused: metrics.library_reused,
    engineReused: metrics.engine_reused,
    bloodRestored: metrics.blood_restored,
    bloodReused: metrics.library_reused && metrics.engine_reused,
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
  yield* AtomicFile.write(`${build}/request`, next, { links: "replace" });
  const metrics = yield* Effect.uninterruptible(compile({ slot, next }, mode, check));
  const changed = yield* publishCompletion(build, temp);
  return {
    directory: changed ? `${build}/${slot}` : current,
    activate: changed ? fs.rename(next, current) : Effect.void,
    changed,
    metrics,
  };
});

type BuildGoal = Pick<Bootstrap, "target"> & Parameters<typeof bindings>[0];

const execute = Effect.fn("Isomer.build")(function* (goal: BuildGoal) {
  const build = (yield* Path.Path).resolve(import.meta.dir, "../.build");
  yield* (yield* FileSystem.FileSystem).makeDirectory(build, { recursive: true });
  if (goal.target === "bindings") {
    yield* claim(build, goal.check ? "shared" : "exclusive");
    return yield* bindings(goal, build);
  }
  const candidate = yield* stage(build, goal);
  const result = yield* bindings(goal, build, candidate.directory);
  yield* candidate.activate;
  return { ...result, ...candidate.metrics, activated: candidate.changed };
}, Effect.scoped);

// Capture policy before the deferred effect can acquire a lock or create
// state. Never infer write permission from a missing flag.
export const buildGoal = ({ target, check, fresh }: BuildGoal): ReturnType<typeof execute> =>
  (target === "build" || target === "bindings") &&
  typeof check === "boolean" &&
  typeof fresh === "boolean"
    ? execute({ target, check, fresh })
    : Effect.fail(new OwnershipError({ cause: "Invalid bootstrap policy" }));
