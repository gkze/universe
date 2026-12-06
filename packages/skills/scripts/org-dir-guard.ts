/** Safety guard, canonical path resolution, directory walker, and SHA-256 hashing. */
import { Array, Config, Effect, FileSystem, Option, Path, Schema, Stream } from "effect";
import {
  MIN_ROOT_SEGMENTS,
  OPAQUE_SUFFIXES,
  PROJECT_MARKERS,
  REFUSED_EXACT,
  REFUSED_HOME_TOP,
  isExcludedName,
  isInsideResolved,
} from "#org-dir-rules";
import { createHash } from "node:crypto";

/** Tagged error raised when `org-dir guard` refuses an unsafe target root. */
export class RefusedError extends Schema.TaggedError<RefusedError>()("RefusedError", {
  reasons: Schema.NonEmptyArray(Schema.String),
}) {
  public override get message(): string {
    return this.reasons.map((reason) => `REFUSED: ${reason}`).join("\n");
  }
}

export type GuardOptions = {
  readonly allowProject: boolean;
  readonly allowSynced: boolean;
  readonly records: string;
};

export type GuardResult = {
  readonly root: string;
  readonly warnings: readonly string[];
};

export type WalkResult = {
  readonly files: readonly string[];
  readonly symlinks: readonly string[];
};

/** Expand a leading `~` against `$HOME`. */
export const expandHome = Effect.fn("expandHome")(function* (raw: string) {
  const home = yield* Config.String("HOME");
  const path = yield* Path.Path;
  if (raw === "~") {
    return home;
  }
  return raw.startsWith("~/") ? path.join(home, raw.slice("~/".length)) : raw;
});

const resolveMissing = (
  cursor: string,
  parts: readonly string[],
): Effect.Effect<string, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    if (cursor === path.dirname(cursor)) {
      return path.join(cursor, ...parts.toReversed());
    }
    const exists = yield* fs.exists(cursor).pipe(Effect.orElseSucceed(() => false));
    if (exists) {
      const base = yield* fs.realPath(cursor).pipe(Effect.orElseSucceed(() => cursor));
      return path.join(base, ...parts.toReversed());
    }
    return yield* resolveMissing(path.dirname(cursor), [...parts, path.basename(cursor)]);
  });

/** Resolve a path canonically, falling back to resolving its deepest existing ancestor. */
export const resolveCanonical = Effect.fn("resolveCanonical")(function* (rawPath: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const absolute = path.resolve(yield* expandHome(rawPath));
  return yield* fs.realPath(absolute).pipe(Effect.catch(() => resolveMissing(absolute, [])));
});

/** Check whether `filePath` is a symbolic link (without following it). */
export const isSymlink = Effect.fn("isSymlink")(function* (filePath: string) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.lstat(filePath).pipe(
    Effect.map((info) => info.type === "SymbolicLink"),
    Effect.catch(() => Effect.succeed(false)),
  );
});

/**
 * Check whether `filePath` exists (without following symlinks); only `NotFound` counts as absent.
 * @param filePath - Path to lstat.
 * @returns True when `filePath` exists (including dangling symlinks).
 */
export const pathExists = (
  filePath: string,
): Effect.Effect<boolean, never, FileSystem.FileSystem> =>
  FileSystem.FileSystem.use((fs) => fs.lstat(filePath)).pipe(
    Effect.as(true),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(false)),
    Effect.orElseSucceed(() => true),
  );

/**
 * Return a file's byte size if readable.
 * @param file - Path to stat.
 * @returns Optional byte size.
 */
export const fileSize = (
  file: string,
): Effect.Effect<Option.Option<number>, never, FileSystem.FileSystem> =>
  FileSystem.FileSystem.use((fs) => fs.stat(file)).pipe(
    Effect.map((info) => Number(info.size)),
    Effect.option,
  );

type StaticCheckInput = {
  readonly homeReal: string;
  readonly options: GuardOptions;
  readonly root: string;
  readonly sep: string;
};

const staticPathErrors = ({
  homeReal,
  options,
  root,
  sep,
}: StaticCheckInput): readonly string[] => {
  const rel = isInsideResolved(root, homeReal, sep) ? root.slice(homeReal.length + 1) : "";
  const first = rel.split(sep)[0] ?? "";
  const opaque = OPAQUE_SUFFIXES.find((suffix) =>
    root.split(sep).some((part) => part.toLowerCase().endsWith(suffix)),
  );
  const synced = [
    `${homeReal}${sep}Library${sep}Mobile Documents`,
    `${homeReal}${sep}Library${sep}CloudStorage`,
  ].find((prefix) => isInsideResolved(root, prefix, sep));
  const badRecords =
    options.records.length === 0 ||
    options.records === "." ||
    options.records === ".." ||
    options.records.includes("/");
  return [
    ...(REFUSED_EXACT.has(root) ? [`${root} is a system or shared root`] : []),
    ...(root === homeReal ? [`${root} is the home directory itself; name a subdirectory`] : []),
    ...(root !== homeReal &&
    synced === undefined &&
    isInsideResolved(root, homeReal, sep) &&
    REFUSED_HOME_TOP.has(first)
      ? [`${root} is under ~/${first}, owned by the OS or an application`]
      : []),
    ...(opaque === undefined ? [] : [`${root} is an opaque bundle or image (${opaque})`]),
    ...(synced !== undefined && !options.allowSynced
      ? [`${root} is cloud-synced (under ${synced}); pass --allow-synced to override`]
      : []),
    ...(root.split(sep).filter((part) => part.length > 0).length < MIN_ROOT_SEGMENTS
      ? [`${root} is too close to the filesystem root`]
      : []),
    ...(badRecords
      ? [`records directory name ${JSON.stringify(options.records)} must be a simple name`]
      : []),
  ];
};

const checkProjectAndAccess = Effect.fn("checkProjectAndAccess")(function* (
  root: string,
  options: GuardOptions,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const hasGit = yield* fs.exists(path.join(root, ".git"));
  const markers = yield* Effect.filter(PROJECT_MARKERS, (marker) =>
    fs.exists(path.join(root, marker)),
  );
  const canAccess = (opts: { readonly readable?: boolean; readonly writable?: boolean }) =>
    fs.access(root, opts).pipe(
      Effect.as(true),
      Effect.catch(() => Effect.succeed(false)),
    );
  const readable = yield* canAccess({ readable: true });
  const writable = yield* canAccess({ writable: true });
  const errors = [
    ...(hasGit && !options.allowProject
      ? [`${root} is a git working tree; pass --allow-project to override`]
      : []),
    ...(readable ? [] : [`${root} is not readable`]),
    ...(writable ? [] : [`${root} is not writable by this user`]),
  ];
  const warnings =
    !hasGit && !options.allowProject && markers.length > 0
      ? [`root looks like a source tree (${markers.join(", ")})`]
      : [];
  return { errors, warnings };
});

const resolveExistingDir = Effect.fn("resolveExistingDir")(function* (raw: string) {
  const fs = yield* FileSystem.FileSystem;
  if (raw.trim().length === 0) {
    return yield* Effect.fail(new RefusedError({ reasons: ["no target directory given"] }));
  }
  const expanded = yield* expandHome(raw);
  if (!(yield* fs.exists(expanded))) {
    return yield* Effect.fail(new RefusedError({ reasons: [`${expanded} does not exist`] }));
  }
  const root = yield* fs.realPath(expanded);
  if ((yield* fs.stat(root)).type !== "Directory") {
    return yield* Effect.fail(new RefusedError({ reasons: [`${root} is not a directory`] }));
  }
  return root;
});

/** Validate that a target directory is safe to organize. */
export const guardRoot = Effect.fn("guardRoot")(function* (raw: string, options: GuardOptions) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* resolveExistingDir(raw);
  const home = yield* Config.String("HOME");
  const homeReal = yield* fs.realPath(home).pipe(Effect.orElseSucceed(() => home));
  const dynamic = yield* checkProjectAndAccess(root, options);
  const [firstError, ...restErrors] = [
    ...staticPathErrors({ homeReal, options, root, sep: path.sep }),
    ...dynamic.errors,
  ];
  if (firstError !== undefined) {
    return yield* Effect.fail(new RefusedError({ reasons: [firstError, ...restErrors] }));
  }
  return { root, warnings: dynamic.warnings } satisfies GuardResult;
});

type WalkOptions = {
  readonly dir: string;
  readonly includeRecords: boolean;
  readonly isTop: boolean;
  readonly records: string;
};

const walkDir = (
  options: WalkOptions,
): Effect.Effect<WalkResult, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const names = (yield* fs
      .readDirectory(options.dir)
      .pipe(Effect.orElseSucceed(Array.empty<string>)))
      .toSorted()
      .filter(
        (name) =>
          name !== ".DS_Store" &&
          !isExcludedName(name) &&
          (options.includeRecords || !options.isTop || name !== options.records),
      );
    const nested = yield* Effect.forEach(names, (name) => {
      const entry = path.join(options.dir, name);
      return Effect.gen(function* () {
        const info = yield* fs.lstat(entry).pipe(Effect.option);
        if (Option.isNone(info)) {
          return { files: [], symlinks: [] } satisfies WalkResult;
        }
        if (info.value.type === "SymbolicLink") {
          return { files: [], symlinks: [entry] } satisfies WalkResult;
        }
        if (info.value.type === "File") {
          return { files: [entry], symlinks: [] } satisfies WalkResult;
        }
        if (info.value.type === "Directory") {
          return yield* walkDir({ ...options, dir: entry, isTop: false });
        }
        return { files: [], symlinks: [] } satisfies WalkResult;
      });
    });
    return {
      files: nested.flatMap((item) => item.files),
      symlinks: nested.flatMap((item) => item.symlinks),
    };
  });

/**
 * Walk `root` without following symlinks, skipping excluded directories and optionally `records`.
 * @param root - Canonical root directory.
 * @param records - Records directory name.
 * @param includeRecords - Whether to include the records directory.
 * @returns Collected regular files and symlink paths.
 */
export const walkTree = (
  root: string,
  records: string,
  includeRecords = false,
): Effect.Effect<WalkResult, never, FileSystem.FileSystem | Path.Path> =>
  walkDir({ dir: root, includeRecords, isTop: true, records });

/** Compute the SHA-256 hex digest of a file. */
export const sha256File = Effect.fn("sha256File")(function* (filePath: string) {
  const fs = yield* FileSystem.FileSystem;
  const hash = createHash("sha256");
  yield* Stream.runForEach(fs.stream(filePath), (chunk) =>
    Effect.sync(() => {
      hash.update(chunk);
    }),
  );
  return hash.digest("hex");
});
