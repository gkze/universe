/**
 * Discover authored repository files using `es-git` (`libgit2`) to evaluate
 * `.gitignore` rules natively in-process (zero `git` subprocesses, zero
 * hardcoded build-output ignore sets).
 *
 * Only paths that are tracked in git yet never linted (matching `.config/hk.pkl`)
 * are filtered beyond `.gitignore`: mise lock digests and vendored upstream Lua.
 */
import { Data, Effect, FileSystem, Path } from "effect";
import type { Repository } from "es-git";
import { openRepository } from "es-git";

/** Raised when `es-git` cannot open the repository or evaluate ignore rules. */
export class GitIgnoreError extends Data.TaggedError("GitIgnoreError")<{
  readonly path: string;
  readonly cause: unknown;
}> {}

const isTrackedUnlintedPath = (relPath: string): boolean =>
  relPath === ".mise/locks" ||
  relPath.startsWith(".mise/locks/") ||
  relPath === "packages/mise-sparkle/lib/distilled" ||
  relPath.startsWith("packages/mise-sparkle/lib/distilled/") ||
  (relPath.startsWith("apps/") && relPath.includes("/mise-config/locks"));

type PlatformError = Effect.Error<ReturnType<FileSystem.FileSystem["stat"]>>;

type WalkFn = (
  dir: string,
  prefix: string,
) => Effect.Effect<void, PlatformError | GitIgnoreError, FileSystem.FileSystem | Path.Path>;

type WalkCtx = {
  readonly repo: Repository;
  readonly repoRoot: string;
  readonly results: string[];
  readonly walkDir: WalkFn;
};

const isGitIgnored = (repo: Repository, relPath: string): Effect.Effect<boolean, GitIgnoreError> =>
  Effect.try({
    try: () => repo.isPathIgnored(relPath),
    catch: (cause) => new GitIgnoreError({ path: relPath, cause }),
  });

const visitEntry = (
  ctx: WalkCtx,
  entry: { readonly type: FileSystem.File.Type; readonly full: string; readonly rel: string },
): Effect.Effect<void, PlatformError | GitIgnoreError, FileSystem.FileSystem | Path.Path> => {
  switch (entry.type) {
    case "Directory": {
      return ctx.walkDir(entry.full, entry.rel);
    }
    case "File": {
      ctx.results.push(entry.rel);
      return Effect.void;
    }
    case "BlockDevice":
    case "CharacterDevice":
    case "FIFO":
    case "Socket":
    case "SymbolicLink":
    case "Unknown": {
      break;
    }
    // No default
  }
  return Effect.void;
};

const collectEntry = (
  ctx: WalkCtx,
  rel: string,
): Effect.Effect<void, PlatformError | GitIgnoreError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    if (isTrackedUnlintedPath(rel) || (yield* isGitIgnored(ctx.repo, rel))) {
      return;
    }
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const full = path.join(ctx.repoRoot, rel);
    const info = yield* fs.lstat(full);
    yield* visitEntry(ctx, { type: info.type, full, rel });
  });

const openGitRepo = (repoRoot: string): Effect.Effect<Repository, GitIgnoreError> =>
  Effect.tryPromise({
    // oxlint-disable-next-line typescript/promise-function-async -- Effect.tryPromise consumes the Promise directly; Effect code avoids async/await.
    try: () => openRepository(repoRoot),
    catch: (cause) => new GitIgnoreError({ path: repoRoot, cause }),
  });

/**
 * Collect all non-gitignored, non-excluded file paths relative to `repoRoot`
 * in deterministic sorted order via `es-git`.
 * @param repoRoot - Absolute path to the repository root.
 * @returns Sorted array of relative file paths.
 */
export const collectRepoFiles = Effect.fn("tangram.collectRepoFiles")(function* (repoRoot: string) {
  const fs = yield* FileSystem.FileSystem;
  const repo = yield* openGitRepo(repoRoot);
  const results: string[] = [];

  const walk: WalkFn = (currentDir, relPrefix) =>
    Effect.gen(function* () {
      const entries = yield* fs.readDirectory(currentDir);
      const visible = entries
        .toSorted()
        .filter((name) => name !== ".git")
        .map((name) => (relPrefix.length === 0 ? name : `${relPrefix}/${name}`));
      yield* Effect.forEach(visible, (rel) =>
        collectEntry({ repo, repoRoot, results, walkDir: walk }, rel),
      );
    });

  yield* walk(repoRoot, "");
  return results;
});
