/**
 * Safety guard, canonical path resolution, directory walker, and SHA-256
 * hashing.
 */
import {
  CLOUD_SYNC_PREFIXES,
  MIN_ROOT_SEGMENTS,
  OPAQUE_SUFFIXES,
  PROJECT_MARKERS,
  REFUSED_EXACT,
  REFUSED_HOME_TOP,
  isExcludedName,
  isInsideResolved,
} from "#org-dir-rules";
import type { IoError, Result } from "#org-dir-result";
import { access, lstat, readFile, readdir, realpath, stat } from "node:fs/promises";
import { err, errorCode, ioError, isErr, ok } from "#org-dir-result";
import { createHash } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

export type RefusedError = {
  readonly _tag: "RefusedError";
  readonly message: string;
  readonly reasons: readonly [string, ...string[]];
};

export const refusedError = (reasons: readonly [string, ...string[]]): RefusedError => ({
  _tag: "RefusedError",
  message: reasons.map((reason) => `REFUSED: ${reason}`).join("\n"),
  reasons,
});

/** Port for computing SHA-256 hex digests of files. */
export type Hasher = {
  readonly sha256File: (filePath: string) => Promise<Result<string, IoError>>;
};

export const nodeHasher: Hasher = {
  sha256File: async (filePath) => {
    try {
      const bytes = await readFile(filePath);
      return ok(createHash("sha256").update(bytes).digest("hex"));
    } catch (error) {
      return err(ioError(error));
    }
  },
};

export type GuardOptions = {
  readonly allowProject: boolean;
  readonly allowSynced: boolean;
  readonly records: string;
};
export type GuardResult = { readonly root: string; readonly warnings: readonly string[] };
export type WalkResult = {
  readonly files: readonly string[];
  readonly symlinks: readonly string[];
};

const currentHome = (): string => process.env["HOME"] ?? os.homedir();

export const expandHome = (raw: string, home = currentHome()): string => {
  if (raw === "~") {
    return home;
  }
  return raw.startsWith("~/") ? path.join(home, raw.slice("~/".length)) : raw;
};

export const canStat = (target: string): Promise<boolean> =>
  stat(target)
    .then(() => true)
    .catch(() => false);

const safeRealpath = (target: string): Promise<string> => realpath(target).catch(() => target);

const resolveMissing = async (cursor: string, parts: readonly string[]): Promise<string> => {
  if (cursor === path.dirname(cursor)) {
    return path.join(cursor, ...parts.toReversed());
  }
  if (await canStat(cursor)) {
    return path.join(await safeRealpath(cursor), ...parts.toReversed());
  }
  return resolveMissing(path.dirname(cursor), [...parts, path.basename(cursor)]);
};

export const resolveCanonical = async (rawPath: string): Promise<string> => {
  const absolute = path.resolve(expandHome(rawPath));
  try {
    return await realpath(absolute);
  } catch {
    return resolveMissing(absolute, []);
  }
};

export const isSymlink = async (filePath: string): Promise<boolean> => {
  try {
    const info = await lstat(filePath);
    return info.isSymbolicLink();
  } catch {
    return false;
  }
};

export const pathExists = async (filePath: string): Promise<boolean> => {
  try {
    await lstat(filePath);
    return true;
  } catch (error) {
    return errorCode(error) !== "ENOENT";
  }
};

export const fileSize = async (file: string): Promise<number | undefined> => {
  try {
    const info = await stat(file);
    return info.size;
  } catch {
    return undefined;
  }
};

const collectErrors = (rules: readonly (readonly [boolean, string])[]): readonly string[] =>
  rules.flatMap(([failed, message]) => (failed ? [message] : []));

type StaticCheckInput = {
  readonly homeReal: string;
  readonly options: GuardOptions;
  readonly root: string;
};

const staticPathErrors = ({ homeReal, options, root }: StaticCheckInput): readonly string[] => {
  const { sep } = path;
  const rel = isInsideResolved(root, homeReal, sep) ? root.slice(homeReal.length + 1) : "";
  const [first = ""] = rel.split(sep);
  const opaque = OPAQUE_SUFFIXES.find((suffix) =>
    root.split(sep).some((part) => part.toLowerCase().endsWith(suffix)),
  );
  const synced = CLOUD_SYNC_PREFIXES.map((segments) => path.join(homeReal, ...segments)).find(
    (prefix) => isInsideResolved(root, prefix, sep),
  );
  const badRecords =
    options.records.length === 0 ||
    options.records === "." ||
    options.records === ".." ||
    options.records.includes("/");
  return collectErrors([
    [REFUSED_EXACT.has(root), `${root} is a system or shared root`],
    [root === homeReal, `${root} is the home directory itself; name a subdirectory`],
    [
      root !== homeReal &&
        synced === undefined &&
        isInsideResolved(root, homeReal, sep) &&
        REFUSED_HOME_TOP.has(first),
      `${root} is under ~/${first}, owned by the OS or an application`,
    ],
    [opaque !== undefined, `${root} is an opaque bundle or image (${opaque ?? ""})`],
    [
      synced !== undefined && !options.allowSynced,
      `${root} is cloud-synced (under ${synced ?? ""}); pass --allow-synced to override`,
    ],
    [
      root.split(sep).filter((part) => part.length > 0).length < MIN_ROOT_SEGMENTS,
      `${root} is too close to the filesystem root`,
    ],
    [badRecords, `records directory name ${JSON.stringify(options.records)} must be a simple name`],
  ]);
};

const canAccess = (root: string, mode: number): Promise<boolean> =>
  access(root, mode)
    .then(() => true)
    .catch(() => false);

const checkProjectAndAccess = async (
  root: string,
  options: GuardOptions,
): Promise<{ readonly errors: readonly string[]; readonly warnings: readonly string[] }> => {
  const [hasGit, markerFlags, readable, writable] = await Promise.all([
    canStat(path.join(root, ".git")),
    Promise.all(PROJECT_MARKERS.map((marker) => canStat(path.join(root, marker)))),
    canAccess(root, fsConstants.R_OK),
    canAccess(root, fsConstants.W_OK),
  ]);
  const markers = PROJECT_MARKERS.filter((_marker, index) => markerFlags[index] === true);
  const errors = collectErrors([
    [
      hasGit && !options.allowProject,
      `${root} is a git working tree; pass --allow-project to override`,
    ],
    [!readable, `${root} is not readable`],
    [!writable, `${root} is not writable by this user`],
  ]);
  const warnings =
    !hasGit && !options.allowProject && markers.length > 0
      ? [`root looks like a source tree (${markers.join(", ")})`]
      : [];
  return { errors, warnings };
};

const resolveExistingDir = async (
  raw: string,
  home: string,
): Promise<Result<string, RefusedError | IoError>> => {
  if (raw.trim().length === 0) {
    return err(refusedError(["no target directory given"]));
  }
  const expanded = expandHome(raw, home);
  try {
    const root = await realpath(expanded);
    const info = await stat(root);
    return info.isDirectory() ? ok(root) : err(refusedError([`${root} is not a directory`]));
  } catch (error) {
    return errorCode(error) === "ENOENT"
      ? err(refusedError([`${expanded} does not exist`]))
      : err(ioError(error));
  }
};

const checkGuardRules = async (
  root: string,
  home: string,
  options: GuardOptions,
): Promise<Result<GuardResult, RefusedError>> => {
  const [homeReal, dynamic] = await Promise.all([
    safeRealpath(home),
    checkProjectAndAccess(root, options),
  ]);
  const [firstError, ...restErrors] = [
    ...staticPathErrors({ homeReal, options, root }),
    ...dynamic.errors,
  ];
  return firstError === undefined
    ? ok({ root, warnings: dynamic.warnings })
    : err(refusedError([firstError, ...restErrors]));
};

export const guardRoot = async (
  raw: string,
  options: GuardOptions,
): Promise<Result<GuardResult, RefusedError | IoError>> => {
  const home = currentHome();
  const rootResult = await resolveExistingDir(raw, home);
  return isErr(rootResult) ? rootResult : checkGuardRules(rootResult.value, home, options);
};

type WalkOptions = {
  readonly dir: string;
  readonly includeRecords: boolean;
  readonly isTop: boolean;
  readonly records: string;
};

const EMPTY_WALK: WalkResult = { files: [], symlinks: [] };

const walkDir = async (options: WalkOptions): Promise<WalkResult> => {
  const entries = await readdir(options.dir).catch(() => [] as string[]);
  const names = entries
    .toSorted()
    .filter(
      (name) =>
        name !== ".DS_Store" &&
        !isExcludedName(name) &&
        (options.includeRecords || !options.isTop || name !== options.records),
    );
  const nested = await Promise.all(
    names.map(async (name): Promise<WalkResult> => {
      const entry = path.join(options.dir, name);
      try {
        const info = await lstat(entry);
        if (info.isSymbolicLink()) {
          return { files: [], symlinks: [entry] };
        }
        if (info.isFile()) {
          return { files: [entry], symlinks: [] };
        }
        return info.isDirectory()
          ? await walkDir({ ...options, dir: entry, isTop: false })
          : EMPTY_WALK;
      } catch {
        return EMPTY_WALK;
      }
    }),
  );
  return {
    files: nested.flatMap((item) => item.files),
    symlinks: nested.flatMap((item) => item.symlinks),
  };
};

export const walkTree = (
  root: string,
  records: string,
  includeRecords = false,
): Promise<WalkResult> => walkDir({ dir: root, includeRecords, isTop: true, records });
