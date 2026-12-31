/**
 * Validate activation specs and store content-addressed objects, generation
 * manifests and receipts in a disposable root.
 */
import { Config, ConfigProvider, Data, Effect, FileSystem, Path, Schema } from "effect";
import { Digest } from "#Digest";

export type ActivationFailureReason =
  | "DriftRefused"
  | "InvalidSpec"
  | "InvalidRoot"
  | "InvalidGeneration"
  | "ObjectCorrupt"
  | "GenerationMissing"
  | "IOFailure";
export class ActivationError extends Data.TaggedError("ActivationError")<{
  readonly reason: ActivationFailureReason;
  readonly detail: string;
  readonly paths?: readonly string[];
}> {}

export type GenerationEntry = {
  readonly path: string;
  readonly content: string | Uint8Array;
  readonly executable?: boolean;
};
export type GenerationSpec = { readonly entries: readonly GenerationEntry[] };
export type ActivationOptions = { readonly pin?: boolean };
export type ActivationResult = {
  readonly generationId: string;
  readonly mutatedCount: number;
  readonly preservedPaths: readonly string[];
};
export type RecoveryResult = {
  readonly generationId?: string;
  readonly repaired: boolean;
  readonly removedStaging: number;
  readonly mutatedCount: number;
};
export type GarbageCollectionResult = {
  readonly collectedCount: number;
  readonly retainedCount: number;
};

export const storeDirectory = "store";
export const generationsDirectory = "generations";
export const currentLink = "current";
export const receiptFile = "receipt.json";
export const filesDirectory = "files";
export const manifestFile = "manifest.json";
export const objectPrefix = "sha256-";
export const stagingPrefix = ".staging-";
export const currentTempPrefix = ".current.tmp-";
export const executableMode = 0o755;
export const fileMode = 0o444;
export const internalNames = new Set([
  storeDirectory,
  generationsDirectory,
  currentLink,
  receiptFile,
]);
export const absent = { tag: "absent" } as const;
const linkDepth = 2;
export type Absent = typeof absent;
export const isAbsent = (value: unknown): value is Absent => value === absent;

const generationPattern = /^gen-[0-9a-f]{64}$/u;
export const isGenerationId = (value: string): boolean =>
  value === value.trim() && generationPattern.test(value);
export const GenerationId = Schema.String.check(
  Schema.makeFilter((value: string) =>
    isGenerationId(value) ? undefined : "Invalid generation id",
  ),
);
export type GenerationId = typeof GenerationId.Type;

export const isValidRelativePath = (input: string): boolean => {
  const segments = input.split("/");
  const [first] = segments;
  return (
    input.length > 0 &&
    !input.includes("\0") &&
    !input.includes("\\") &&
    !input.startsWith("/") &&
    first !== undefined &&
    !internalNames.has(first) &&
    segments.every((segment) => segment !== "" && segment !== "." && segment !== "..")
  );
};

const relativePath = Schema.String.check(
  Schema.makeFilter((value: string) =>
    isValidRelativePath(value) ? undefined : "Invalid relative path",
  ),
);
const manifestEntry = Schema.Struct({
  path: relativePath,
  digest: Digest,
  executable: Schema.Boolean,
});
export const manifestSchema = Schema.Struct({
  version: Schema.Literal(1),
  generation: GenerationId,
  entries: Schema.Array(manifestEntry),
}).check(
  Schema.makeFilter((manifest) =>
    new Set(manifest.entries.map((entry) => entry.path)).size === manifest.entries.length
      ? undefined
      : "Manifest entries must have distinct paths",
  ),
);
export type Manifest = typeof manifestSchema.Type;
export const receiptSchema = Schema.Struct({
  version: Schema.Literal(1),
  active: Schema.Union([Schema.Literal(""), GenerationId]),
  pinned: Schema.Array(GenerationId),
});
export type Receipt = typeof receiptSchema.Type;

export type PreparedEntry = {
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly digest: string;
  readonly executable: boolean;
};
export type Generation = {
  readonly id: string;
  readonly manifest: Manifest;
  readonly entries: readonly PreparedEntry[];
};
export type Ctx = {
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly root: string;
  readonly mutations: { count: number };
};

const io = (cause: unknown) => new ActivationError({ reason: "IOFailure", detail: String(cause) });
export const guard = <Value, Failure, Requirements>(
  effect: Effect.Effect<Value, Failure, Requirements>,
): Effect.Effect<Value, ActivationError, Requirements> => effect.pipe(Effect.mapError(io));
export const corrupt = (detail: string): Effect.Effect<never, ActivationError> =>
  Effect.fail(new ActivationError({ reason: "ObjectCorrupt", detail }));
export const fail = (
  reason: ActivationFailureReason,
  detail: string,
  paths?: readonly string[],
): Effect.Effect<never, ActivationError> =>
  Effect.fail(
    new ActivationError(paths === undefined ? { reason, detail } : { reason, detail, paths }),
  );
export const record = (ctx: Ctx): Effect.Effect<void> =>
  Effect.sync(() => {
    ctx.mutations.count += 1;
  });
export const at = (ctx: Ctx, ...segments: readonly string[]): string =>
  ctx.path.join(ctx.root, ...segments);
export const generationIdFromLink = (target: string): string | Absent => {
  const segments = target.split("/");
  const [, generation] = segments;
  return segments.length === linkDepth &&
    segments[0] === generationsDirectory &&
    generation !== undefined &&
    isGenerationId(generation)
    ? generation
    : absent;
};

type PathAndFs = Pick<Ctx, "fs" | "path">;
const pathExists = (ctx: PathAndFs, file: string): Effect.Effect<boolean, ActivationError> =>
  ctx.fs.stat(file).pipe(
    Effect.as(true),
    Effect.catchIf(
      (error) => error.reason._tag === "NotFound",
      () => Effect.succeed(false),
    ),
    guard,
  );
const canonicalPath = (ctx: PathAndFs, input: string): Effect.Effect<string, ActivationError> => {
  const walk = (
    current: string,
    trailing: readonly string[],
  ): Effect.Effect<string, ActivationError> =>
    pathExists(ctx, current).pipe(
      Effect.flatMap((exists) => {
        if (exists) {
          return guard(ctx.fs.realPath(current)).pipe(
            Effect.map((real) =>
              trailing.length === 0 ? real : ctx.path.join(real, ...trailing.toReversed()),
            ),
          );
        }
        const parent = ctx.path.dirname(current);
        if (parent === current) {
          return Effect.succeed(
            trailing.length === 0 ? current : ctx.path.join(current, ...trailing.toReversed()),
          );
        }
        return walk(parent, [...trailing, ctx.path.basename(current)]);
      }),
    );
  return walk(ctx.path.resolve(input), []);
};
type OsModule = { readonly homedir: () => string };
const isOsModule = (value: unknown): value is OsModule =>
  typeof value === "object" &&
  value !== null &&
  "homedir" in value &&
  typeof value.homedir === "function";
const nodeHomedir = (): string => {
  const candidate: unknown = process.getBuiltinModule("node:os");
  return isOsModule(candidate) ? candidate.homedir() : "";
};
const homeCandidates = Effect.fn("Activation.homeCandidates")(function* () {
  const candidates: string[] = [];
  const envHome = yield* Config.String("HOME")
    .pipe(Config.withDefault(""))
    .parse(ConfigProvider.fromEnv({ preserveEmptyStrings: true }))
    .pipe(Effect.orElseSucceed(() => ""));
  if (envHome.trim() !== "") {
    candidates.push(envHome);
  }
  const osHome = nodeHomedir();
  if (osHome.trim() !== "") {
    candidates.push(osHome);
  }
  return candidates;
});
const homePaths = Effect.fn("Activation.homePaths")(function* (ctx: PathAndFs) {
  const candidates = yield* homeCandidates();
  if (candidates.length === 0) {
    return yield* fail("InvalidRoot", "Cannot resolve a home directory to protect");
  }
  const canonical = yield* Effect.forEach(candidates, (candidate) => canonicalPath(ctx, candidate));
  return [...new Set(canonical)];
});
const isFilesystemRoot = (path: Path.Path, candidate: string): boolean =>
  candidate === path.sep || path.dirname(candidate) === candidate;
const isSameOrAncestor = (path: Path.Path, candidate: string, home: string): boolean => {
  if (candidate === home) {
    return true;
  }
  const prefix = candidate.endsWith(path.sep) ? candidate : `${candidate}${path.sep}`;
  return home.startsWith(prefix);
};
const guardRoot = (
  path: Path.Path,
  root: string,
  homes: readonly string[],
): Effect.Effect<void, ActivationError> => {
  if (isFilesystemRoot(path, root)) {
    return fail("InvalidRoot", `Refusing filesystem root ${root}`, [root]);
  }
  return homes.some((home) => isSameOrAncestor(path, root, home))
    ? fail("InvalidRoot", `Refusing non-disposable root ${root}`, [root])
    : Effect.void;
};

export const context = Effect.fn("Activation.context")(function* (rootInput: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const base = { fs, path, mutations: { count: 0 } };
  const root = yield* canonicalPath(base, rootInput);
  const homes = yield* homePaths(base);
  yield* guardRoot(path, root, homes);
  return { ...base, root } satisfies Ctx;
});
export const statOf = (
  ctx: Ctx,
  file: string,
): Effect.Effect<FileSystem.File.Info | Absent, ActivationError> =>
  ctx.fs.lstat(file).pipe(
    Effect.catchIf(
      (error) => error.reason._tag === "NotFound",
      () => Effect.succeed(absent),
    ),
    guard,
  );
export const linkTextOf = (
  ctx: Ctx,
  file: string,
): Effect.Effect<string | Absent, ActivationError> =>
  ctx.fs.readLink(file).pipe(
    Effect.catchIf(
      (error) => error.reason._tag === "NotFound",
      () => Effect.succeed(absent),
    ),
    guard,
  );
