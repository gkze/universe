/**
 * Synchronizes each Bun workspace package's `package.json` `"bin"` executables
 * into `.mise/bin/<workspace-dir>/<bin-name>` so `mise.toml` can expose each
 * package's own executables on `$PATH` when `cwd` is inside that package (and
 * expose `apps/cli-universe` at the repository root) without leaking
 * dependency binaries from `node_modules/.bin`.
 */
import { Command, Flag } from "effect/cli";
import { Console, Data, Effect, FileSystem, Option, Path, Schema } from "effect";
import { DeclaredWorkspaces } from "effected/workspaces/DeclaredWorkspaces";
import type { PlatformError } from "effect";
import { StagedFile } from "effected/files/StagedFile";

const notFound = -1;

const BinFieldSchema = Schema.Union([Schema.String, Schema.Record(Schema.String, Schema.String)]);

const PackageManifestSchema = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.String,
    bin: Schema.optional(BinFieldSchema),
  }),
);

/** One exported executable declared by a workspace package. */
export type WorkspaceBin = {
  readonly workspaceDir: string;
  readonly name: string;
  readonly target: string;
};

/** Result of reconciling `.mise/bin` against the workspace manifests. */
export type SyncResult = {
  readonly linked: readonly WorkspaceBin[];
  readonly removed: readonly string[];
};

/** Raised when a declared `"bin"` target file does not exist on disk. */
export class MissingBinTargetError extends Data.TaggedError("MissingBinTargetError")<{
  readonly workspaceDir: string;
  readonly name: string;
  readonly target: string;
}> {
  public override get message(): string {
    return `${this.workspaceDir}: bin "${this.name}" target "${this.target}" does not exist`;
  }
}

/** Raised when a declared `"bin"` executable name is not a plain filename. */
export class InvalidBinNameError extends Data.TaggedError("InvalidBinNameError")<{
  readonly workspaceDir: string;
  readonly name: string;
}> {
  public override get message(): string {
    return `${this.workspaceDir}: invalid bin name "${this.name}"`;
  }
}

const unscopedName = (pkgName: string): string => {
  const slash = pkgName.indexOf("/");
  return slash === notFound ? pkgName : pkgName.slice(slash + 1);
};

const isPlainFilename = (name: string): boolean =>
  name.length > 0 && name !== "." && name !== ".." && !name.includes("/") && !name.includes("\\");

/**
 * Extract all declared executables from a parsed workspace `package.json`.
 * Supports both the string shorthand (`"bin": "./src/Bin.ts"`) and the record
 * form (`"bin": { "universe": "./src/Bin.ts" }`).
 * @param workspaceDir - Workspace directory relative to the repository root.
 * @param manifest - Decoded workspace `package.json` fields.
 * @returns The validated executable entries for this workspace.
 */
export const extractPackageBins = (
  workspaceDir: string,
  manifest: {
    readonly name: string;
    readonly bin?: string | Readonly<Record<string, string>> | undefined;
  },
): Effect.Effect<readonly WorkspaceBin[], InvalidBinNameError> => {
  if (manifest.bin === undefined) {
    return Effect.succeed([]);
  }
  const entries: readonly (readonly [string, string])[] =
    typeof manifest.bin === "string"
      ? [[unscopedName(manifest.name), manifest.bin]]
      : Object.entries(manifest.bin);
  return Effect.forEach(entries, ([name, target]) =>
    isPlainFilename(name)
      ? Effect.succeed({ workspaceDir, name, target })
      : Effect.fail(new InvalidBinNameError({ workspaceDir, name })),
  );
};

const readWorkspaceBins = Effect.fn("WorkspaceBins.readWorkspaceBins")(function* (
  repoRoot: string,
  workspaceDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const manifestPath = path.join(repoRoot, workspaceDir, "package.json");
  const text = yield* fs.readFileString(manifestPath);
  const manifest = yield* Schema.decodeUnknownEffect(PackageManifestSchema)(text);
  return yield* extractPackageBins(workspaceDir, manifest);
});

const collectWorkspaceBins = Effect.fn("WorkspaceBins.collectWorkspaceBins")(function* (
  repoRoot: string,
) {
  const collected = yield* Effect.forEach(
    yield* DeclaredWorkspaces.directories(repoRoot),
    (workspaceDir) => readWorkspaceBins(repoRoot, workspaceDir),
  );
  return collected.flat();
});

const replaceSymlinkIfChanged = Effect.fn("WorkspaceBins.replaceSymlinkIfChanged")(function* (
  linkPath: string,
  relativeTarget: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const existing = yield* fs.readLink(linkPath).pipe(Effect.option);
  if (Option.isSome(existing) && existing.value === relativeTarget) {
    return;
  }
  yield* StagedFile.symlink(linkPath, relativeTarget);
});

const ensureBinLink = Effect.fn("WorkspaceBins.ensureBinLink")(function* (
  repoRoot: string,
  binRoot: string,
  bin: WorkspaceBin,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const absTarget = path.resolve(repoRoot, bin.workspaceDir, bin.target);
  if (!(yield* fs.exists(absTarget))) {
    return yield* new MissingBinTargetError(bin);
  }
  const linkDir = path.join(binRoot, bin.workspaceDir);
  const linkPath = path.join(linkDir, bin.name);
  yield* fs.makeDirectory(linkDir, { recursive: true });
  yield* replaceSymlinkIfChanged(linkPath, path.relative(linkDir, absTarget));
  return linkPath;
});

type PruneOutcome = {
  readonly kept: boolean;
  readonly removed: readonly string[];
};

const pruneFileEntry = Effect.fn("WorkspaceBins.pruneFileEntry")(function* (
  fullPath: string,
  desiredFiles: ReadonlySet<string>,
) {
  if (desiredFiles.has(fullPath)) {
    return { kept: true, removed: [] } satisfies PruneOutcome;
  }
  const fs = yield* FileSystem.FileSystem;
  yield* fs.remove(fullPath, { force: true });
  return { kept: false, removed: [fullPath] } satisfies PruneOutcome;
});

const pruneStaleEntries = (
  dir: string,
  desiredFiles: ReadonlySet<string>,
): Effect.Effect<PruneOutcome, PlatformError.PlatformError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const entries = yield* fs.readDirectory(dir);
    const outcomes = yield* Effect.forEach(entries, (entry) =>
      Effect.gen(function* () {
        const fullPath = path.join(dir, entry);
        const stat = yield* fs.lstat(fullPath);
        if (stat.type !== "Directory") {
          return yield* pruneFileEntry(fullPath, desiredFiles);
        }
        const sub = yield* pruneStaleEntries(fullPath, desiredFiles);
        if (!sub.kept) {
          yield* fs.remove(fullPath, { recursive: true, force: true });
        }
        return sub;
      }),
    );
    return {
      kept: outcomes.some((outcome) => outcome.kept),
      removed: outcomes.flatMap((outcome) => outcome.removed),
    };
  });

const pruneBinRoot = Effect.fn("WorkspaceBins.pruneBinRoot")(function* (
  binRoot: string,
  desiredFiles: ReadonlySet<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  if (!(yield* fs.exists(binRoot))) {
    return [] as readonly string[];
  }
  const outcome = yield* pruneStaleEntries(binRoot, desiredFiles);
  if (!outcome.kept) {
    yield* fs.remove(binRoot, { recursive: true, force: true });
  }
  return outcome.removed;
});

/**
 * Reconcile `.mise/bin/<workspace-dir>/<bin-name>` symlinks against every
 * workspace package's `package.json` `"bin"` declaration.
 * @param repoRoot - Absolute path to the repository root.
 * @returns The linked bin entries and any pruned stale symlink paths.
 */
export const syncWorkspaceBins = Effect.fn("WorkspaceBins.syncWorkspaceBins")(function* (
  repoRoot: string,
) {
  const path = yield* Path.Path;
  const bins = yield* collectWorkspaceBins(repoRoot);
  const binRoot = path.join(repoRoot, ".mise", "bin");
  const linkedPaths = yield* Effect.forEach(bins, (bin) => ensureBinLink(repoRoot, binRoot, bin));
  const removed = yield* pruneBinRoot(binRoot, new Set(linkedPaths));
  return { linked: bins, removed } satisfies SyncResult;
});

const rootFlag = Flag.String("root").pipe(
  Flag.withAlias("r"),
  Flag.optional,
  Flag.withDescription("Repository root directory (defaults to current working directory)"),
);

/** Composable `effect/cli` command to synchronize `.mise/bin` symlinks. */
export const command = Command.make("sync-bins", { root: rootFlag }, (opts) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const repoRoot = Option.match(opts.root, {
      onNone: () => path.resolve("."),
      onSome: (dir) => path.resolve(dir),
    });
    const result = yield* syncWorkspaceBins(repoRoot);
    yield* Console.log(
      `sync-bins: ${String(result.linked.length)} linked, ${String(result.removed.length)} removed`,
    );
  }),
).pipe(Command.withDescription("Sync workspace package.json bin executables into .mise/bin"));
