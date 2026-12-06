/**
 * Typed Effect `Context.Service` + `Layer` client over upstream `tangram_client`
 * (`#native`, built via `napi-rs` from `src/native.rs`), plus `Effect.acquireRelease`
 * / `Scope` daemon lifecycle management.
 *
 * - `TangramNativeLive` talks directly to `$TANGRAM_DIRECTORY/socket` via the
 *   native `tangram_client` Rust library (zero hand-rolled HTTP/SSE, zero
 *   per-file `tg health` / `tg checkin` subprocess spawns).
 * - `makeTangramNativeMemory` provides an in-memory test `Layer` for `bun test`
 *   without requiring a live Tangram daemon.
 */
import * as Subprocess from "@universe/effect-bun/Subprocess";
import { CheckinResponseSchema, HealthResponseSchema } from "#schemas";
import { Config, Context, Data, Effect, FileSystem, Layer, Option, Path, Schema } from "effect";
import { nativeCheckin, nativeHealth } from "#native";
import type { HealthResponse } from "#schemas";
import type { Scope } from "effect";

/** Raised when the Tangram daemon socket is unreachable or unhealthy. */
export class ServerUnavailableError extends Data.TaggedError("ServerUnavailableError")<{
  readonly socketPath: string;
  readonly cause: unknown;
}> {}

/** Raised when a native `tangram_client` check-in fails. */
export class CheckinError extends Data.TaggedError("CheckinError")<{
  readonly path: string;
  readonly message: string;
}> {}

/** Raised when a `tg build` invocation fails. */
export class BuildError extends Data.TaggedError("BuildError")<{
  readonly target: string;
  readonly cause: unknown;
}> {}

/** Handle for talking to a running Tangram daemon over its Unix domain socket. */
export type TangramClient = {
  readonly tgBin: string;
  readonly tgDir: string;
  readonly socketPath: string;
  readonly clientEnv: Readonly<Record<string, string>>;
  readonly repoRoot: string;
};

/** Effect service interface for native `tangram_client` operations. */
export type TangramNativeShape = {
  readonly health: (socketPath: string) => Effect.Effect<HealthResponse, ServerUnavailableError>;
  readonly checkin: (socketPath: string, absPath: string) => Effect.Effect<string, CheckinError>;
};

/** Effect `Context.Service` tag for the `napi-rs` `tangram_client` bridge. */
const TangramNative = Context.Service<TangramNativeShape>("universe/tangram/TangramNative");

/** Live `Layer` backed by upstream `tangram_client` via `#native`. */
export const TangramNativeLive: Layer.Layer<TangramNativeShape> = Layer.succeed(TangramNative, {
  health: (socketPath) =>
    Effect.tryPromise({
      // oxlint-disable-next-line typescript/promise-function-async -- Effect.tryPromise consumes the Promise directly; Effect code avoids async/await.
      try: () => nativeHealth(socketPath),
      catch: (cause) => new ServerUnavailableError({ socketPath, cause }),
    }).pipe(
      Effect.flatMap((raw) =>
        Schema.decodeUnknownEffect(HealthResponseSchema)(raw).pipe(
          Effect.mapError((cause) => new ServerUnavailableError({ socketPath, cause })),
        ),
      ),
    ),
  checkin: (socketPath, absPath) =>
    Effect.tryPromise({
      // oxlint-disable-next-line typescript/promise-function-async -- Effect.tryPromise consumes the Promise directly; Effect code avoids async/await.
      try: () => nativeCheckin(socketPath, absPath),
      catch: (cause) => new CheckinError({ path: absPath, message: String(cause) }),
    }).pipe(
      Effect.flatMap((artifactId) =>
        Schema.decodeUnknownEffect(CheckinResponseSchema)({ artifactId }).pipe(
          Effect.map((decoded) => decoded.artifactId),
          Effect.mapError((cause) => new CheckinError({ path: absPath, message: String(cause) })),
        ),
      ),
    ),
});

/** Recorded calls captured by `makeTangramNativeMemory`. */
export type TangramNativeMemoryState = {
  readonly healthSockets: string[];
  readonly checkedInPaths: string[];
};

/**
 * Create an in-memory `TangramNative` `Layer` for unit testing host
 * orchestration without a live Tangram daemon.
 * @param version - Fake daemon version string returned by `health`.
 * @returns Layer and inspectable call log.
 */
export const makeTangramNativeMemory = (
  version = "0.0.0-memory",
): {
  readonly layer: Layer.Layer<TangramNativeShape>;
  readonly state: TangramNativeMemoryState;
} => {
  const healthSockets: string[] = [];
  const checkedInPaths: string[] = [];
  let seq = 0;

  const layer = Layer.succeed(TangramNative, {
    health: (socketPath) =>
      Effect.sync(() => {
        healthSockets.push(socketPath);
        return { version };
      }),
    checkin: (_socketPath, absPath) =>
      Effect.sync(() => {
        checkedInPaths.push(absPath);
        seq += 1;
        return `fil_mem_${seq}`;
      }),
  });
  return { layer, state: { healthSockets, checkedInPaths } };
};

/**
 * Build the platform dynamic-library env var so `tg` finds mise's `liblzma.5`.
 * @param platform - Node/Bun `process.platform` string.
 * @param libDir - Directory containing `liblzma.5`.
 * @returns Environment variables for launching `tg server start`.
 */
export const libraryEnv = (platform: string, libDir: string): Readonly<Record<string, string>> =>
  platform === "darwin" ? { DYLD_LIBRARY_PATH: libDir } : { LD_LIBRARY_PATH: libDir };

/**
 * Query daemon health via `TangramNative`.
 * @param socketPath - Absolute path to `$TANGRAM_DIRECTORY/socket`.
 * @returns Decoded `HealthResponse`.
 */
export const checkHealth = (
  socketPath: string,
): Effect.Effect<HealthResponse, ServerUnavailableError, TangramNativeShape> =>
  Effect.flatMap(TangramNative, (native) => native.health(socketPath));

/**
 * Check in an absolute file or directory path via `TangramNative` (`--no-lock`).
 * @param client - Connected `TangramClient`.
 * @param absPath - Absolute filesystem path to check in.
 * @returns Bare content-addressed artifact ID (`fil_...` or `dir_...`).
 */
export const checkinOverSocket = (
  client: TangramClient,
  absPath: string,
): Effect.Effect<string, CheckinError, TangramNativeShape> =>
  Effect.flatMap(TangramNative, (native) => native.checkin(client.socketPath, absPath));

/**
 * Resolve a mise-managed executable via `mise which` + `realPath` and check it
 * in over the Tangram daemon socket.
 * @param client - Connected `TangramClient`.
 * @param toolName - Executable name managed by mise.
 * @returns Bare content-addressed artifact ID (`fil_...`).
 */
export const checkinMiseBinary = Effect.fn("tangram.checkinMiseBinary")(function* (
  client: TangramClient,
  toolName: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const bin = (yield* Subprocess.output(["mise", "which", toolName])).trim();
  return yield* checkinOverSocket(client, yield* fs.realPath(bin));
});

type SpawnerEnv = Effect.Services<ReturnType<typeof Subprocess.output>>;

/**
 * Run `tg --no-remotes build` against a target expression with a typed
 * `BuildError` failure channel.
 * @param client - Connected `TangramClient`.
 * @param target - Tangram target reference (e.g. `./packages/tangram#checkFiles`).
 * @param extraArgs - Additional CLI arguments passed to `tg build`.
 * @returns Captured stdout from `tg build --view none`.
 */
export const buildTargetCli = (
  client: TangramClient,
  target: string,
  extraArgs: readonly string[],
): Effect.Effect<string, BuildError, SpawnerEnv> =>
  Subprocess.output(
    [client.tgBin, "--no-remotes", "build", "--no-lock", target, ...extraArgs, "--view", "none"],
    { cwd: client.repoRoot, env: client.clientEnv },
  ).pipe(Effect.mapError((cause) => new BuildError({ target, cause })));

const optionalEnv = (name: string) =>
  Config.option(Config.String(name)).pipe(Effect.orElseSucceed(() => Option.none<string>()));

const resolveTangramDataDir = Effect.fn("tangram.resolveTangramDataDir")(function* () {
  const path = yield* Path.Path;
  const explicit = yield* optionalEnv("TANGRAM_DIRECTORY");
  if (Option.isSome(explicit)) {
    return explicit.value;
  }
  const home = Option.getOrElse(yield* optionalEnv("HOME"), () => "/tmp");
  const xdgData = Option.getOrElse(yield* optionalEnv("XDG_DATA_HOME"), () =>
    path.join(home, ".local", "share"),
  );
  return path.join(xdgData, "tangram");
});

const resolveMiseBins = Effect.fn("tangram.resolveMiseBins")(function* () {
  const path = yield* Path.Path;
  const { tgBin, xzDir } = yield* Effect.all(
    {
      tgBin: Subprocess.output(["mise", "which", "tg"]).pipe(Effect.map((out) => out.trim())),
      xzDir: Subprocess.output(["mise", "where", "conda:xz-tools"]).pipe(
        Effect.map((out) => out.trim()),
      ),
    },
    { concurrency: "unbounded" },
  );
  return { tgBin, libDir: path.join(xzDir, "lib") };
});

/**
 * Connect to the persistent XDG Tangram daemon, probing health via `TangramNative`
 * first and starting `tg server start` only when unavailable.
 * @param repoRoot - Absolute path to the repository root.
 * @returns Connected `TangramClient`.
 */
export const ensurePersistentServer = Effect.fn("tangram.ensurePersistentServer")(function* (
  repoRoot: string,
) {
  const path = yield* Path.Path;
  const { tgBin, libDir } = yield* resolveMiseBins();
  const tgDir = yield* resolveTangramDataDir();
  const socketPath = path.join(tgDir, "socket");
  const clientEnv: Record<string, string> = { TANGRAM_DIRECTORY: tgDir };
  const serverEnv: Record<string, string> = {
    ...libraryEnv(process.platform, libDir),
    TANGRAM_DIRECTORY: tgDir,
  };
  const healthy = yield* checkHealth(socketPath).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );
  if (!healthy) {
    yield* Subprocess.run([tgBin, "server", "start"], { env: serverEnv });
  }
  return { tgBin, tgDir, socketPath, clientEnv, repoRoot } satisfies TangramClient;
});

type EphemeralError =
  | Effect.Error<ReturnType<FileSystem.FileSystem["makeTempDirectory"]>>
  | Effect.Error<ReturnType<typeof Subprocess.output>>;

type EphemeralEnv = SpawnerEnv | FileSystem.FileSystem | Path.Path | Scope.Scope;

/**
 * Acquire an isolated ephemeral Tangram server backed by a short `/tmp` socket
 * directory, guaranteed to stop and delete its directory when the `Scope` closes.
 * @param repoRoot - Absolute path to the repository root.
 * @returns Scoped `TangramClient` managed via `Effect.acquireRelease`.
 */
export const acquireEphemeralServer = (
  repoRoot: string,
): Effect.Effect<TangramClient, EphemeralError, EphemeralEnv> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { tgBin, libDir } = yield* resolveMiseBins();
    // Keep the Unix socket path short (< 104 bytes on macOS sun_path) and tie
    // directory cleanup to the Scope even if `tg server start` fails.
    const tgDir = yield* fs.makeTempDirectoryScoped({ directory: "/tmp", prefix: "tg-check-" });
    const socketPath = path.join(tgDir, "socket");
    const clientEnv: Record<string, string> = { TANGRAM_DIRECTORY: tgDir };
    const serverEnv: Record<string, string> = {
      ...libraryEnv(process.platform, libDir),
      TANGRAM_DIRECTORY: tgDir,
    };
    return yield* Effect.acquireRelease(
      Subprocess.run([tgBin, "server", "start"], { env: serverEnv }).pipe(
        Effect.as({ tgBin, tgDir, socketPath, clientEnv, repoRoot } satisfies TangramClient),
      ),
      (client) =>
        Subprocess.run([client.tgBin, "server", "stop"], { env: client.clientEnv }).pipe(
          Effect.ignore,
        ),
    );
  });
