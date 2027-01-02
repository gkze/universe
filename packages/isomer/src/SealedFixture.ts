/**
 * Shared schemas, content-addressed staging helpers, and `sealed-exec` runners
 * for live macOS Seatbelt integration suites.
 */
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path, Schema, Stream } from "effect";
import { ChildProcess } from "effect/process";
import type { ChildProcessSpawner } from "effect/process";
import type { PlatformError } from "effect/PlatformError";
import { Run } from "effected/commands/Run";
import { expect } from "bun:test";
import { sha256Hex } from "#Digest";

export const privateMode = 0o700;
export const sealedTimeout = "60 seconds";
export const defaultTimeoutMs = 10_000;
export const buildTimeoutMs = 30_000;
export const macPlatform = { execution: "MacOSARM64", target: "MacOSARM64" } as const;

const hex32 = /^[a-f0-9]{64}$/u;
const encoder = new TextEncoder();

const Hex32Schema = Schema.String.check(Schema.isPattern(hex32));
const NonNegIntSchema = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const ObjectRefSchema = Schema.Struct({ digest: Hex32Schema, length: NonNegIntSchema });
const ManifestEntrySchema = Schema.Struct({
  name: Schema.String,
  kind: Schema.Literals(["Bool", "Int", "Text", "File", "Directory", "Symlink"]),
  digest: Schema.String,
  length: NonNegIntSchema,
  executable: Schema.Boolean,
});
const DirectoryInnerSchema = Schema.Struct({
  digest: Hex32Schema,
  length: NonNegIntSchema,
  entries: Schema.Array(ManifestEntrySchema),
});
export const SealedResultSchema = Schema.Struct({
  key_digest: Hex32Schema,
  value_hash: Hex32Schema,
  manifest: ObjectRefSchema,
  value: Schema.Struct({ Directory: DirectoryInnerSchema }),
  reused: Schema.Boolean,
  fingerprint: Schema.String,
  exit_code: Schema.Int,
});

export const decodeSealedResult = Schema.decodeEffect(Schema.fromJsonString(SealedResultSchema), {
  onExcessProperty: "error",
});

export type SealedResult = typeof SealedResultSchema.Type;
export type StagedRef = { digest: string; length: number };
export type SealedFileInput = {
  path: string;
  kind: "File";
  digest: string;
  length: number;
  executable: boolean;
  target: "";
};

export const stageBytes = (
  root: string,
  content: string,
): Effect.Effect<StagedRef, PlatformError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const bytes = encoder.encode(content);
    const digest = sha256Hex(bytes);
    yield* fs.writeFile(`${root}/sha256-${digest}`, bytes);
    return { digest, length: bytes.byteLength };
  });

export const sha256File = (
  filePath: string,
): Effect.Effect<string, PlatformError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return sha256Hex(yield* fs.readFile(filePath));
  });

export const fileInput = (path: string, ref: StagedRef, executable = false): SealedFileInput => ({
  path,
  kind: "File",
  digest: ref.digest,
  length: ref.length,
  executable,
  target: "",
});

export const enginePath = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return yield* fs.realPath(path.resolve(import.meta.dir, "../.build/current/engine"));
});

const execSealed = (
  target: { readonly engine: string; readonly root: string },
  request: unknown,
  extraEnv?: Record<string, string>,
) => {
  const stdin = Stream.make(encoder.encode(JSON.stringify(request)));
  return Run.text(
    ChildProcess.make(target.engine, ["sealed-exec", target.root], {
      stdin,
      env: extraEnv,
      extendEnv: true,
    }),
  );
};

type ExecError = Effect.Error<ReturnType<typeof execSealed>>;

export type SealedRunner = {
  readonly run: (
    request: unknown,
    extraEnv?: Record<string, string>,
  ) => Effect.Effect<
    SealedResult,
    ExecError | Schema.SchemaError,
    ChildProcessSpawner.ChildProcessSpawner
  >;
  readonly expectFail: (
    request: unknown,
    expectedError?: string,
  ) => Effect.Effect<ExecError, string, ChildProcessSpawner.ChildProcessSpawner>;
};

export const makeSealedRunner = (engine: string, root: string): SealedRunner => ({
  run: (request: unknown, extraEnv?: Record<string, string>) =>
    execSealed({ engine, root }, request, extraEnv).pipe(Effect.flatMap(decodeSealedResult)),
  expectFail: (request: unknown, expectedError?: string) =>
    Effect.gen(function* () {
      const err = yield* Effect.flip(execSealed({ engine, root }, request));
      if (expectedError !== undefined) expect(err.stdout).toContain(`"${expectedError}"`);

      return err;
    }),
});

export type ShBuilder = (
  script: string,
  overrides?: Record<string, unknown>,
) => Record<string, unknown>;

export const makeShBuilder =
  (shPath: string, shDigest: string): ShBuilder =>
  (script: string, overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    operation: "sh-test",
    semantics_version: 1,
    tool: { Executable: { path: shPath, digest: shDigest } },
    arguments: ["-c", script],
    env: [],
    inputs: [],
    read_only_grants: ["/usr/lib", "/System"],
    executable_grants: ["/bin", "/usr/bin"],
    declared_outputs: [{ path: "out.txt", kind: "File" }],
    timeout_ms: defaultTimeoutMs,
    platforms: macPlatform,
    extra_trace: [],
    ...overrides,
  });

export const makeBunRequest = (
  bunPath: string,
  bunDigest: string,
  fields: Record<string, unknown>,
): Record<string, unknown> => ({
  semantics_version: 1,
  tool: { Executable: { path: bunPath, digest: bunDigest } },
  env: [{ key: "NO_COLOR", value: "1" }],
  read_only_grants: ["/System", "/usr/lib"],
  executable_grants: [],
  timeout_ms: buildTimeoutMs,
  platforms: macPlatform,
  extra_trace: [],
  ...fields,
});

const resolveHostTools = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const [shPath, bunPath] = yield* Effect.all([
    fs.realPath("/bin/sh"),
    fs.realPath(process.execPath),
  ]);
  const [shDigest, bunDigest] = yield* Effect.all([sha256File(shPath), sha256File(bunPath)]);
  return { shPath, shDigest, bunPath, bunDigest };
});

export const setupSealedRoot = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const [root, outside, engine, tools] = yield* Effect.all([
    Testing.temporaryDirectory.pipe(Effect.flatMap((dir) => fs.realPath(dir))),
    Testing.temporaryDirectory.pipe(Effect.flatMap((dir) => fs.realPath(dir))),
    enginePath,
    resolveHostTools,
  ]);
  yield* fs.chmod(root, privateMode);
  yield* Run.text(ChildProcess.make(engine, ["pending", root], { stdin: "ignore" }));
  return {
    fs,
    root,
    outside,
    engine,
    bunPath: tools.bunPath,
    bunDigest: tools.bunDigest,
    ...makeSealedRunner(engine, root),
    sh: makeShBuilder(tools.shPath, tools.shDigest),
  };
});

const collectRegularFiles = (
  target: string,
): Effect.Effect<readonly string[], PlatformError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const info = yield* fs.stat(target);
    if (info.type === "File") return [yield* fs.realPath(target)];

    if (info.type !== "Directory") return [];

    const names = (yield* fs.readDirectory(target)).toSorted();
    const nested = yield* Effect.forEach(names, (name) =>
      collectRegularFiles(path.join(target, name)),
    );
    return nested.flat();
  });

export const resolveBloodToolchain = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const raw = yield* Run.text(ChildProcess.make("mise", ["which", "blood"], { stdin: "ignore" }));
  const bloodPath = yield* fs.realPath(raw.trim());
  const stdStoreDir = path.join(path.dirname(bloodPath), "std-store");
  const stdStoreFiles = yield* collectRegularFiles(stdStoreDir);
  return { bloodPath, stdStoreFiles };
});
