/**
 * Mirror and freshness-check `effect/dist/**\/*.d.ts` declaration modules into
 * `src/generated/types/**\/*.tg.ts`.
 */
import { Data, Effect, FileSystem, Path } from "effect";
import { rewriteDeclarationSpecifiers } from "#surface";

/** Raised when `--check` finds a generated file missing, stale, or unexpected. */
export class StaleBundleError extends Data.TaggedError("StaleBundleError")<{
  readonly path: string;
}> {}

type PlatformError = Effect.Error<ReturnType<FileSystem.FileSystem["stat"]>>;

type DeclWalkFn = (
  dir: string,
  prefix: string,
) => Effect.Effect<void, PlatformError, FileSystem.FileSystem>;

type DeclWalkCtx = {
  readonly files: string[];
  readonly dirs: Set<string>;
  readonly walk: DeclWalkFn;
};

type DeclEntry = {
  readonly type: FileSystem.File.Type;
  readonly full: string;
  readonly rel: string;
};

const dtsSuffixLength = ".d.ts".length;

const visitDeclarationEntry = (
  ctx: DeclWalkCtx,
  entry: DeclEntry,
): Effect.Effect<void, PlatformError, FileSystem.FileSystem> => {
  switch (entry.type) {
    case "Directory": {
      ctx.dirs.add(entry.rel);
      return ctx.walk(entry.full, entry.rel);
    }
    case "File": {
      if (entry.rel.endsWith(".d.ts")) {
        ctx.files.push(entry.rel);
      }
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

const collectDeclarationFiles = Effect.fn("tangram.collectDeclarationFiles")(function* (
  distDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const files: string[] = [];
  const dirs = new Set<string>();
  const walk: DeclWalkFn = (currentDir, relPrefix) =>
    Effect.gen(function* () {
      const entries = yield* fs.readDirectory(currentDir);
      for (const name of entries.toSorted()) {
        const full = path.join(currentDir, name);
        const rel = relPrefix.length === 0 ? name : `${relPrefix}/${name}`;
        const info = yield* fs.stat(full);
        yield* visitDeclarationEntry({ files, dirs, walk }, { type: info.type, full, rel });
      }
    });
  yield* walk(distDir, "");
  return { files, dirs };
});

const renderDeclarationFile = Effect.fn("tangram.renderDeclarationFile")(function* (
  distDir: string,
  relFile: string,
  isDirectory: (subpath: string) => boolean,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const source = yield* fs.readFileString(path.join(distDir, relFile));
  const depth = relFile.split("/").length - 1;
  const content = rewriteDeclarationSpecifiers(source, depth, isDirectory);
  const targetRel = `${relFile.slice(0, relFile.length - dtsSuffixLength)}.tg.ts`;
  return { targetRel, content };
});

/**
 * Assert that a generated file on disk matches `expected`, failing with `StaleBundleError`.
 */
export const assertFresh = Effect.fn("tangram.assertFresh")(function* (
  filePath: string,
  expected: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const actual = yield* fs.readFileString(filePath).pipe(Effect.orElseSucceed(() => ""));
  if (actual !== expected) {
    yield* new StaleBundleError({ path: filePath });
  }
});

/**
 * Mirror all `.d.ts` files from `distDir` into `typesOutDir` as `.tg.ts` modules.
 */
export const mirrorDeclarations = Effect.fn("tangram.mirrorDeclarations")(function* (
  distDir: string,
  typesOutDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { files, dirs } = yield* collectDeclarationFiles(distDir);
  const isDirectory = (subpath: string): boolean => dirs.has(subpath);

  yield* fs.remove(typesOutDir, { recursive: true, force: true });
  yield* fs.makeDirectory(typesOutDir, { recursive: true });

  yield* Effect.forEach(
    files,
    (relFile) =>
      Effect.gen(function* () {
        const { targetRel, content } = yield* renderDeclarationFile(distDir, relFile, isDirectory);
        const targetPath = path.join(typesOutDir, targetRel);
        yield* fs.makeDirectory(path.dirname(targetPath), { recursive: true });
        yield* fs.writeFileString(targetPath, content);
      }),
    { concurrency: "unbounded" },
  );

  return files.length;
});

const collectExistingFiles = Effect.fn("tangram.collectExistingFiles")(function* (
  typesOutDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (!(yield* fs.exists(typesOutDir))) {
    return new Set<string>();
  }
  const existing = new Set<string>();
  const walk: DeclWalkFn = (currentDir, relPrefix) =>
    Effect.gen(function* () {
      const entries = yield* fs.readDirectory(currentDir);
      for (const name of entries.toSorted()) {
        const full = path.join(currentDir, name);
        const rel = relPrefix.length === 0 ? name : `${relPrefix}/${name}`;
        const info = yield* fs.stat(full);
        if (info.type === "Directory") {
          yield* walk(full, rel);
        } else if (info.type === "File") {
          existing.add(rel);
        }
      }
    });
  yield* walk(typesOutDir, "");
  return existing;
});

/**
 * Verify that `typesOutDir` contains the exact rewritten `.tg.ts` mirror of `distDir`.
 */
export const assertDeclarationsFresh = Effect.fn("tangram.assertDeclarationsFresh")(function* (
  distDir: string,
  typesOutDir: string,
) {
  const path = yield* Path.Path;
  const { files, dirs } = yield* collectDeclarationFiles(distDir);
  const isDirectory = (subpath: string): boolean => dirs.has(subpath);
  const expectedRelPaths = new Set<string>();

  yield* Effect.forEach(
    files,
    (relFile) =>
      Effect.gen(function* () {
        const { targetRel, content } = yield* renderDeclarationFile(distDir, relFile, isDirectory);
        expectedRelPaths.add(targetRel);
        yield* assertFresh(path.join(typesOutDir, targetRel), content);
      }),
    { concurrency: "unbounded" },
  );

  const existing = yield* collectExistingFiles(typesOutDir);
  for (const rel of existing) {
    if (!expectedRelPaths.has(rel)) {
      yield* new StaleBundleError({ path: path.join(typesOutDir, rel) });
    }
  }
});
