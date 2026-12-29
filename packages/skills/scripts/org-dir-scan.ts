/**
 * Read-only header and inventory reporting for `org-dir`.
 */
import {
  COUNT_COL_WIDTH,
  EXT_COL_WIDTH,
  EXT_COUNT_WIDTH,
  EXT_SIZE_WIDTH,
  NAME_COL_WIDTH,
  PROJECT_MARKERS,
  SIZE_COL_WIDTH,
  TOP_EXT_LIMIT,
  humanSize,
  isExcludedName,
} from "#org-dir-rules";
import { canStat, fileSize, walkTree } from "#org-dir-guard";
import { groupBy, sumAll, writeLines } from "#org-dir-result";
import { lstat, readdir, stat } from "node:fs/promises";
import type { Stats } from "node:fs";
import path from "node:path";

const readDirSafe = async (dir: string): Promise<readonly string[]> => {
  try {
    return await readdir(dir);
  } catch {
    return [];
  }
};

const isDirectory = async (target: string): Promise<boolean> => {
  try {
    const info = await stat(target);
    return info.isDirectory();
  } catch {
    return false;
  }
};

type HeaderReport = {
  readonly hasLegacyArchive: boolean;
  readonly passes: readonly string[];
  readonly recDir: string;
  readonly root: string;
  readonly warnings: readonly string[];
};

const renderHeaderReport = (report: HeaderReport): readonly string[] => [
  `target: ${report.root}\nrecords: ${report.recDir}`,
  report.passes.length > 0
    ? `prior passes (${String(report.passes.length)}): ${report.passes.join(", ")}`
    : "prior passes: none recorded here",
  ...(report.hasLegacyArchive
    ? ["note: this root keeps pass records in Archive/; pass --records Archive."]
    : []),
  ...report.warnings.map((warning) => `warning: ${warning}`),
];

/**
 * Print target root, records path, prior passes, and guard warnings.
 * @param root - Canonical target root.
 * @param records - Records directory name.
 * @param warnings - Non-fatal guard warnings.
 */
export const printHeader = async (
  root: string,
  records: string,
  warnings: readonly string[],
): Promise<void> => {
  const recDir = path.join(root, records);
  const [recNames, legacy] = await Promise.all([
    readDirSafe(recDir),
    readDirSafe(path.join(root, "Archive")),
  ]);
  const sortedNames = recNames.toSorted();
  const dirFlags = await Promise.all(
    sortedNames.map((name) =>
      name === "quarantine" ? Promise.resolve(false) : isDirectory(path.join(recDir, name)),
    ),
  );
  const passes = sortedNames.filter((_name, index) => dirFlags[index] === true);
  writeLines(
    renderHeaderReport({
      hasLegacyArchive: legacy.some((entry) => entry.endsWith(".moves.tsv")),
      passes,
      recDir,
      root,
      warnings,
    }),
  );
};

const treeStats = async (dir: string, records: string) => {
  const walked = await walkTree(dir, records, true);
  const sizes = await Promise.all(walked.files.map((file) => fileSize(file)));
  return {
    bytes: sumAll(sizes.flatMap((size) => (size === undefined ? [] : [size]))),
    files: walked.files.length,
    symlinks: walked.symlinks.length,
  };
};

type SubdirEntry = {
  readonly bytes: number;
  readonly files: number;
  readonly level: number;
  readonly relPath: string;
  readonly symlinks: number;
};

type SubdirOptions = {
  readonly depth: number;
  readonly dir: string;
  readonly level: number;
  readonly records: string;
  readonly root: string;
};

const collectSubdirs = async (options: SubdirOptions): Promise<readonly SubdirEntry[]> => {
  const stats = await treeStats(options.dir, options.records);
  const self: SubdirEntry = {
    ...stats,
    level: options.level,
    relPath: path.relative(options.root, options.dir),
  };
  if (options.level + 1 >= options.depth) {
    return [self];
  }
  const rawChildren = await readDirSafe(options.dir);
  const children = rawChildren.toSorted().filter((name) => !isExcludedName(name));
  const nested = await Promise.all(
    children.map(async (name): Promise<readonly SubdirEntry[]> => {
      const child = path.join(options.dir, name);
      try {
        const info = await lstat(child);
        return info.isDirectory()
          ? await collectSubdirs({ ...options, dir: child, level: options.level + 1 })
          : [];
      } catch {
        return [];
      }
    }),
  );
  return [self, ...nested.flat()];
};

const classifyKind = (info: Stats, name: string, records: string) => {
  if (info.isFile()) {
    return "loose" as const;
  }
  if (!info.isDirectory() || name === records) {
    return "skip" as const;
  }
  return isExcludedName(name) ? ("excluded" as const) : ("dir" as const);
};

const classifyOne = async (root: string, records: string, name: string) => {
  const entry = path.join(root, name);
  try {
    const info = await lstat(entry);
    return { entry, kind: classifyKind(info, name, records) };
  } catch {
    return { entry, kind: "skip" as const };
  }
};

type ExtBucket = {
  readonly bytes: number;
  readonly count: number;
  readonly ext: string;
};

type LooseFileRow = {
  readonly name: string;
  readonly size: number | undefined;
};

type InventoryReport = {
  readonly dirCount: number;
  readonly entryCount: number;
  readonly excluded: readonly string[];
  readonly extensions: readonly ExtBucket[];
  readonly loose: readonly LooseFileRow[];
  readonly records: string;
  readonly signals: readonly string[];
  readonly subdirs: readonly SubdirEntry[];
  readonly symlinks: readonly string[];
};

const renderSkippedSection = (
  label: string,
  items: readonly string[],
  suffix = "",
): readonly string[] =>
  items.length === 0
    ? []
    : [
        `\n${label} (skipped, ${String(items.length)}):`,
        ...items.map((item) => `  ${item}${suffix}`),
      ];

const renderSubdir = (entry: SubdirEntry): string => {
  const linkNote = entry.symlinks > 0 ? ` +${String(entry.symlinks)} symlink` : "";
  return `${"  ".repeat(entry.level + 1)}${entry.relPath}/ ${humanSize(entry.bytes).padStart(SIZE_COL_WIDTH)}  ${String(entry.files).padStart(COUNT_COL_WIDTH)} files${linkNote}`;
};

const renderInventoryReport = (report: InventoryReport): readonly string[] => [
  `\nentries: ${String(report.entryCount)}  dirs: ${String(report.dirCount)}  loose files: ${String(report.loose.length)}\n\ndirectories:`,
  ...(report.subdirs.length === 0 ? ["  (none)"] : report.subdirs.map(renderSubdir)),
  ...renderSkippedSection("excluded directories", report.excluded, "/"),
  "\nloose files:",
  ...(report.loose.length === 0
    ? ["  (none)"]
    : report.loose.map(
        ({ name, size }) =>
          `  ${name.padEnd(NAME_COL_WIDTH)} ${(size === undefined ? "?" : humanSize(size)).padStart(SIZE_COL_WIDTH)}`,
      )),
  ...renderSkippedSection("symlinks", report.symlinks),
  `\nextensions (live tree, ${report.records} excluded):`,
  ...(report.extensions.length === 0
    ? ["  (none)"]
    : report.extensions.map(
        ({ bytes, count, ext }) =>
          `  ${ext.padEnd(EXT_COL_WIDTH)} ${String(count).padStart(EXT_COUNT_WIDTH)} files ${humanSize(bytes).padStart(EXT_SIZE_WIDTH)}`,
      )),
  ...(report.signals.length > 0 ? [`\nroot signals: ${report.signals.join(", ")}`] : []),
];

const buildHistogram = async (files: readonly string[]): Promise<readonly ExtBucket[]> => {
  const sized = await Promise.all(
    files.map(async (file) => ({
      bytes: (await fileSize(file)) ?? 0,
      ext: path.extname(file).toLowerCase() || "(none)",
    })),
  );
  return [...groupBy(sized, (item) => item.ext).entries()]
    .map(([ext, items]): ExtBucket => ({
      bytes: sumAll(items.map((item) => item.bytes)),
      count: items.length,
      ext,
    }))
    .toSorted((left, right) => right.count - left.count)
    .slice(0, TOP_EXT_LIMIT);
};

const collectInventory = async (
  root: string,
  records: string,
  depth: number,
): Promise<InventoryReport> => {
  const rawNames = await readDirSafe(root);
  const names = rawNames.toSorted().filter((name) => name !== ".DS_Store");
  const grouped = groupBy(
    await Promise.all(names.map((name) => classifyOne(root, records, name))),
    (item) => item.kind,
  );
  const dirs = (grouped.get("dir") ?? []).map((item) => item.entry);
  const loosePaths = (grouped.get("loose") ?? []).map((item) => item.entry);
  const [subdirsNested, loose, walked, markerFlags] = await Promise.all([
    Promise.all(dirs.map((dir) => collectSubdirs({ depth, dir, level: 0, records, root }))),
    Promise.all(
      loosePaths.map(async (file): Promise<LooseFileRow> => ({
        name: path.basename(file),
        size: await fileSize(file),
      })),
    ),
    walkTree(root, records, false),
    Promise.all(PROJECT_MARKERS.map((marker) => canStat(path.join(root, marker)))),
  ]);
  return {
    dirCount: dirs.length,
    entryCount: names.length,
    excluded: (grouped.get("excluded") ?? []).map((item) => path.relative(root, item.entry)),
    extensions: await buildHistogram(walked.files),
    loose,
    records,
    signals: PROJECT_MARKERS.filter((_marker, index) => markerFlags[index] === true),
    subdirs: subdirsNested.flat(),
    symlinks: walked.symlinks.map((link) => path.relative(root, link)),
  };
};

/**
 * Report directory shape, loose files, symlinks, and extension histogram.
 * @param root - Canonical target root.
 * @param records - Records directory name.
 * @param depth - Folder tree display depth.
 */
export const runInventory = async (root: string, records: string, depth: number): Promise<void> => {
  writeLines(renderInventoryReport(await collectInventory(root, records, depth)));
};
