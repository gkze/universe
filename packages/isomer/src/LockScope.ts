/**
 * Resolve which `Isomer.lock` a workspace member, excluded device directory or
 * standalone repository owns. Rejects undeclared nested locks.
 */
// oxlint-disable eslint/max-lines -- Scope matching, canonicalization and failure classification form one resolver.
import { Data, Effect, FileSystem, Path } from "effect";

export type WorkspaceScopeConfig = {
  readonly rootDir: string;
  readonly members: readonly string[];
  readonly exclude?: readonly string[];
};
export type LockScopeOptions = { readonly lockOverride?: string };
export type LockScopeKind = "workspace" | "standalone" | "override";
export type LockScopeResolution = {
  readonly kind: LockScopeKind;
  readonly targetDir: string;
  readonly lockPath: string;
  readonly workspaceRoot?: string;
};
export type LockScopeFailureReason = "InvalidScope" | "IOFailure";

export class LockScopeError extends Data.TaggedError("LockScopeError")<{
  readonly reason: LockScopeFailureReason;
  readonly detail: string;
}> {}

export class NestedLockConflict extends Data.TaggedError("NestedLockConflict")<{
  readonly reason: "NestedLockConflict";
  readonly targetDir: string;
  readonly nestedLock: string;
  readonly workspaceRoot: string;
  readonly lockPath: string;
}> {
  public override get message(): string {
    return `Nested lock ${this.nestedLock} conflicts with workspace lock ${this.lockPath}`;
  }
}

export type LockScopeFailure = LockScopeError | NestedLockConflict;

const normalizePattern = (pattern: string): readonly string[] =>
  pattern
    .replaceAll("\\", "/")
    .split("/")
    .filter((segment) => segment.length > 0 && segment !== ".");

const segmentRegExp = (pattern: string): RegExp => {
  let source = "";
  for (const character of pattern)
    if (character === "*") source += "[^/]*";
    else if (character === "?") source += "[^/]";
    else source += character.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);

  return new RegExp(`^${source}$`, "u");
};

const matchesSegments = (pattern: readonly string[], path: readonly string[]): boolean => {
  const [head] = pattern;
  if (head === undefined) return path.length === 0;
  if (head === "**") {
    if (matchesSegments(pattern.slice(1), path)) return true;
    return path.length > 0 && matchesSegments(pattern, path.slice(1));
  }
  const [current] = path;
  if (current === undefined) return false;
  return segmentRegExp(head).test(current) && matchesSegments(pattern.slice(1), path.slice(1));
};

export const matchesScopePattern = (relativePath: string, pattern: string): boolean => {
  const pathSegments = relativePath
    .replaceAll("\\", "/")
    .split("/")
    .filter((segment) => segment.length > 0 && segment !== ".");
  const patternSegments = normalizePattern(pattern);
  if (pathSegments.length === 0 || patternSegments.length === 0) return false;
  for (let length = 1; length <= pathSegments.length; length += 1)
    if (matchesSegments(patternSegments, pathSegments.slice(0, length))) return true;
  return false;
};

const isOutside = (relative: string, separator: string): boolean => {
  if (relative.length === 0) return false;
  if (relative.startsWith(separator) || relative.startsWith("/")) return true;
  const [first] = relative.split(separator);
  return first === "..";
};

type TargetClassification = {
  readonly resolvedTarget: string;
  readonly root: string;
  readonly relative: string;
  readonly outside: boolean;
  readonly member: boolean;
  readonly excluded: boolean;
  readonly excludeRoot: string | undefined;
};

const ioFailure = (detail: string): LockScopeError =>
  new LockScopeError({ reason: "IOFailure", detail });

const existsOrFailure = (
  fs: FileSystem.FileSystem,
  current: string,
): Effect.Effect<boolean, LockScopeError> =>
  fs
    .exists(current)
    .pipe(
      Effect.mapError((cause) => ioFailure(`Cannot inspect path ${current}: ${String(cause)}`)),
    );

const realPathOrFailure = (
  fs: FileSystem.FileSystem,
  current: string,
): Effect.Effect<string, LockScopeError> =>
  fs
    .realPath(current)
    .pipe(
      Effect.mapError((cause) =>
        ioFailure(`Cannot canonicalize path ${current}: ${String(cause)}`),
      ),
    );

const canonicalizePath = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  candidate: string,
): Effect.Effect<string, LockScopeError> => {
  const resolved = path.resolve(candidate);
  const walk = (
    current: string,
    missing: readonly string[],
  ): Effect.Effect<string, LockScopeError> =>
    Effect.gen(function* () {
      if (yield* existsOrFailure(fs, current)) {
        const canonical = yield* realPathOrFailure(fs, current);
        return missing.length === 0 ? canonical : path.join(canonical, ...missing);
      }
      const parent = path.dirname(current);
      if (parent === current) return resolved;
      return yield* walk(parent, [path.basename(current), ...missing]);
    });
  return walk(resolved, []);
};

type TargetClassificationInput = {
  readonly path: Path.Path;
  readonly resolvedTarget: string;
  readonly root: string;
  readonly workspaceConfig: WorkspaceScopeConfig;
};

const excludeScopeSegments = (
  segments: readonly string[],
  patterns: readonly string[],
): readonly string[] => {
  for (let length = 1; length <= segments.length; length += 1) {
    const prefix = segments.slice(0, length).join("/");
    if (patterns.some((pattern) => matchesScopePattern(prefix, pattern)))
      return segments.slice(0, length);
  }
  return [];
};

const classifyTarget = ({
  path,
  resolvedTarget,
  root,
  workspaceConfig,
}: TargetClassificationInput): TargetClassification => {
  const relativeRaw = path.relative(root, resolvedTarget);
  const relative = relativeRaw.split(path.sep).join("/");
  const segments = relative.split("/").filter((segment) => segment.length > 0 && segment !== ".");
  const outside = isOutside(relativeRaw, path.sep);
  const member =
    !outside &&
    (segments.length === 0 ||
      workspaceConfig.members.some((pattern) => matchesScopePattern(relative, pattern)));
  const excludePatterns = workspaceConfig.exclude ?? [];
  const excluded =
    !outside && excludePatterns.some((pattern) => matchesScopePattern(relative, pattern));
  const excludeSegments = excluded ? excludeScopeSegments(segments, excludePatterns) : [];
  const excludeRoot =
    excludeSegments.length === 0 ? undefined : path.join(root, ...excludeSegments);
  return {
    resolvedTarget,
    root,
    relative: segments.join("/"),
    outside,
    member,
    excluded,
    excludeRoot,
  };
};

type OverrideInput = {
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly targetDir: string;
  readonly lockOverride: string;
};

const resolveOverride = ({
  fs,
  path,
  targetDir,
  lockOverride,
}: OverrideInput): Effect.Effect<LockScopeResolution, LockScopeError> =>
  Effect.gen(function* () {
    if (lockOverride.length === 0)
      return yield* Effect.fail(
        new LockScopeError({
          reason: "InvalidScope",
          detail: "lockOverride must not be empty",
        }),
      );
    const resolvedTarget = yield* canonicalizePath(fs, path, targetDir);
    const lockPath = yield* canonicalizePath(fs, path, lockOverride);
    return {
      kind: "override",
      targetDir: resolvedTarget,
      lockPath,
    } satisfies LockScopeResolution;
  });

const ancestorDirectories = (path: Path.Path, target: string, root: string): readonly string[] => {
  const directories: string[] = [];
  let current = target;
  while (current !== root) {
    directories.push(current);
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return directories;
};

type NestedLockCheck = {
  readonly targetDir: string;
  readonly scopeRoot: string;
  readonly lockPath: string;
  readonly workspaceRoot: string;
};

const ensureNoNestedLock = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  check: NestedLockCheck,
): Effect.Effect<void, LockScopeFailure> =>
  Effect.gen(function* () {
    const nestedLocks = ancestorDirectories(path, check.targetDir, check.scopeRoot)
      .map((directory) => path.join(directory, "Isomer.lock"))
      .filter((nestedLock) => nestedLock !== check.lockPath);
    for (const nestedLock of nestedLocks) {
      const exists = yield* fs.exists(nestedLock).pipe(
        Effect.mapError(
          (cause) =>
            new LockScopeError({
              reason: "IOFailure",
              detail: `Cannot inspect nested lock ${nestedLock}: ${String(cause)}`,
            }),
        ),
      );
      if (exists)
        yield* Effect.fail(
          new NestedLockConflict({
            reason: "NestedLockConflict",
            targetDir: check.targetDir,
            nestedLock,
            workspaceRoot: check.workspaceRoot,
            lockPath: check.lockPath,
          }),
        );
    }
  });

const standaloneResolution = (targetDir: string, lockPath: string): LockScopeResolution => ({
  kind: "standalone",
  targetDir,
  lockPath,
});

const resolveClassification = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  classification: TargetClassification,
): Effect.Effect<LockScopeResolution, LockScopeFailure> =>
  Effect.gen(function* () {
    if (classification.outside)
      return standaloneResolution(
        classification.resolvedTarget,
        path.join(classification.resolvedTarget, "Isomer.lock"),
      );
    if (classification.excluded) {
      const scopeRoot = classification.excludeRoot ?? classification.resolvedTarget;
      const lockPath = path.join(scopeRoot, "Isomer.lock");
      yield* ensureNoNestedLock(fs, path, {
        targetDir: classification.resolvedTarget,
        scopeRoot,
        lockPath,
        workspaceRoot: scopeRoot,
      });
      return standaloneResolution(classification.resolvedTarget, lockPath);
    }
    if (!classification.member)
      return yield* Effect.fail(
        new LockScopeError({
          reason: "InvalidScope",
          detail: `Directory ${classification.relative} is inside workspace root ${classification.root} but is neither a member nor excluded`,
        }),
      );
    const lockPath = path.join(classification.root, "Isomer.lock");
    yield* ensureNoNestedLock(fs, path, {
      targetDir: classification.resolvedTarget,
      scopeRoot: classification.root,
      lockPath,
      workspaceRoot: classification.root,
    });
    return {
      kind: "workspace",
      targetDir: classification.resolvedTarget,
      lockPath,
      workspaceRoot: classification.root,
    } satisfies LockScopeResolution;
  });

export const resolveLockScope = (
  targetDir: string,
  workspaceConfig: WorkspaceScopeConfig,
  options?: LockScopeOptions,
): Effect.Effect<LockScopeResolution, LockScopeFailure, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    if (options?.lockOverride !== undefined)
      return yield* resolveOverride({
        fs,
        path,
        targetDir,
        lockOverride: options.lockOverride,
      });
    const root = yield* canonicalizePath(fs, path, workspaceConfig.rootDir);
    const resolvedTarget = yield* canonicalizePath(fs, path, targetDir);
    const classification = classifyTarget({ path, resolvedTarget, root, workspaceConfig });
    return yield* resolveClassification(fs, path, classification);
  });
