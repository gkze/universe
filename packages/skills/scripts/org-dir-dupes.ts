/**
 * Duplicate and version-cluster scanners for `org-dir`.
 */
import { HASH_PREVIEW_LENGTH, humanSize, normalizeStem } from "#org-dir-rules";
import { fileSize, nodeHasher, walkTree } from "#org-dir-guard";
import { groupBy, isOk, writeLines } from "#org-dir-result";
import type { Hasher } from "#org-dir-guard";
import path from "node:path";

export type DupesOptions = {
  readonly includeRecords: boolean;
  readonly minSize: number;
  readonly records: string;
  readonly root: string;
};

export type DupeGroup = {
  readonly hash: string;
  readonly members: readonly string[];
  readonly size: number;
};

export type DupesReport = {
  readonly groups: readonly DupeGroup[];
  readonly scanned: number;
};

export type VersionCluster = {
  readonly differs: boolean;
  readonly members: readonly string[];
};

export type VersionsReport = {
  readonly clusters: readonly VersionCluster[];
  readonly differing: readonly VersionCluster[];
  readonly scanned: number;
};

const groupDuplicates = <Item>(
  items: readonly Item[],
  keyOf: (item: Item) => string,
): readonly (readonly [string, readonly Item[]])[] =>
  [...groupBy(items, keyOf).entries()].filter(([, members]) => members.length > 1);

const hashGroup = async (
  size: number,
  files: readonly string[],
  hasher: Hasher,
): Promise<readonly DupeGroup[]> => {
  const hashed = await Promise.all(
    files.map(async (file) => {
      const digest = await hasher.sha256File(file);
      return isOk(digest) ? [{ file, hash: digest.value }] : [];
    }),
  );
  return groupDuplicates(hashed.flat(), (item) => item.hash).map(([hash, items]): DupeGroup => ({
    hash,
    members: items.map((item) => item.file).toSorted(),
    size,
  }));
};

const groupBySize = (
  sized: readonly { readonly file: string; readonly size: number | undefined }[],
  minSize: number,
): readonly (readonly [number, readonly string[]])[] => {
  const eligible = sized.flatMap(({ file, size }) =>
    size !== undefined && size >= minSize ? [{ bytes: size, file }] : [],
  );
  return groupDuplicates(eligible, (item) => String(item.bytes)).map(([, items]) => [
    items[0]?.bytes ?? 0,
    items.map((item) => item.file),
  ]);
};

/**
 * Compute byte-identical duplicate groups by size and SHA-256.
 * @param options - Scan options.
 * @param hasher - SHA-256 hasher port (defaults to `nodeHasher`).
 * @returns Duplicate groups and scanned file count.
 */
export const findDupes = async (
  options: DupesOptions,
  hasher: Hasher = nodeHasher,
): Promise<DupesReport> => {
  const walked = await walkTree(options.root, options.records, options.includeRecords);
  const sized = await Promise.all(
    walked.files.map(async (file) => ({ file, size: await fileSize(file) })),
  );
  const nested = await Promise.all(
    groupBySize(sized, options.minSize).map(([size, files]) => hashGroup(size, files, hasher)),
  );
  const groups = nested
    .flat()
    .toSorted(
      (left, right) =>
        right.size - left.size || (left.members[0] ?? "").localeCompare(right.members[0] ?? ""),
    );
  return { groups, scanned: walked.files.length };
};

const renderDupesReport = (report: DupesReport, root: string): readonly string[] => [
  `scanned: ${String(report.scanned)} files under ${root}\nresult: ${String(report.groups.length)} byte-identical duplicate groups`,
  ...report.groups.map(
    (group, index) =>
      `\n[${String(index + 1)}] ${humanSize(group.size)} x${String(group.members.length)}  sha256 ${group.hash.slice(0, HASH_PREVIEW_LENGTH)}\n${group.members.map((member) => `    ${path.relative(root, member)}`).join("\n")}`,
  ),
];

/**
 * Find and print byte-identical duplicate groups by size and SHA-256.
 * @param options - Scan options.
 * @param hasher - SHA-256 hasher port (defaults to `nodeHasher`).
 */
export const runDupes = async (
  options: DupesOptions,
  hasher: Hasher = nodeHasher,
): Promise<void> => {
  const report = await findDupes(options, hasher);
  writeLines(renderDupesReport(report, options.root));
};

const bucketByStem = (files: readonly string[]): readonly (readonly string[])[] => {
  const keyed = files.flatMap((file) => {
    const stem = normalizeStem(path.basename(file));
    return stem.length > 0 ? [{ file, key: `${path.dirname(file)}\0${stem}` }] : [];
  });
  return groupDuplicates(keyed, (item) => item.key).map(([, items]) =>
    items.map((item) => item.file),
  );
};

export type VersionsOptions = {
  readonly includeRecords: boolean;
  readonly records: string;
  readonly root: string;
};

/**
 * Compute same-name, differing-byte version clusters.
 * @param options - Scan options.
 * @param hasher - SHA-256 hasher port (defaults to `nodeHasher`).
 * @returns All clusters, differing clusters, and scanned count.
 */
export const findVersions = async (
  options: VersionsOptions,
  hasher: Hasher = nodeHasher,
): Promise<VersionsReport> => {
  const walked = await walkTree(options.root, options.records, options.includeRecords);
  const clusters = await Promise.all(
    bucketByStem(walked.files).map(async (members): Promise<VersionCluster> => {
      const results = await Promise.all(members.map((file) => hasher.sha256File(file)));
      const unreadable = results.some((item) => !isOk(item));
      const unique = new Set(results.flatMap((item) => (isOk(item) ? [item.value] : [])));
      return { differs: unreadable || unique.size > 1, members: members.toSorted() };
    }),
  );
  return {
    clusters,
    differing: clusters.filter((item) => item.differs),
    scanned: walked.files.length,
  };
};

const renderVersionsReport = (report: VersionsReport, root: string): readonly string[] => [
  `scanned: ${String(report.scanned)} files under ${root}\nsame-name clusters with differing bytes (versions, keep both): ${String(report.differing.length)}`,
  ...report.differing.map(
    ({ members }) =>
      `  [${String(members.length)}] ${path.relative(root, path.dirname(members[0] ?? root)) || "."}/${normalizeStem(path.basename(members[0] ?? ""))}`,
  ),
  `\nsame-name clusters that are byte-identical (see dupes): ${String(report.clusters.length - report.differing.length)}`,
];

/**
 * Report same-name, differing-byte version clusters.
 * @param options - Scan options.
 * @param hasher - SHA-256 hasher port (defaults to `nodeHasher`).
 */
export const runVersions = async (
  options: VersionsOptions,
  hasher: Hasher = nodeHasher,
): Promise<void> => {
  const report = await findVersions(options, hasher);
  writeLines(renderVersionsReport(report, options.root));
};
