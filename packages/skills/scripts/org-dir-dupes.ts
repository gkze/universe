/** Duplicate and version-cluster scanners for `org-dir`. */
import { Console, Effect, Option, Path } from "effect";
import { HASH_PREVIEW_LENGTH, humanSize, normalizeStem } from "#org-dir-rules";
import { fileSize, sha256File, walkTree } from "#org-dir-guard";

type DupesOptions = {
  readonly includeRecords: boolean;
  readonly minSize: number;
  readonly records: string;
  readonly root: string;
};

const hashGroup = Effect.fn("hashGroup")(function* (size: number, files: readonly string[]) {
  const hashed = yield* Effect.forEach(files, (file) =>
    sha256File(file).pipe(
      Effect.option,
      Effect.map((hash) => ({ file, hash })),
    ),
  );
  const byHash = new Map<string, string[]>();
  for (const item of hashed) {
    if (item.hash._tag === "Some") {
      byHash.set(item.hash.value, [...(byHash.get(item.hash.value) ?? []), item.file]);
    }
  }
  return [...byHash.entries()]
    .filter(([, members]) => members.length > 1)
    .map(([hash, members]) => ({ hash, members: members.toSorted(), size }));
});

const groupBySize = (
  sized: readonly {
    readonly file: string;
    readonly size: Option.Option<number>;
  }[],
  minSize: number,
): readonly (readonly [number, readonly string[]])[] => {
  const bySize = new Map<number, string[]>();
  for (const item of sized) {
    if (Option.isSome(item.size) && item.size.value >= minSize) {
      bySize.set(item.size.value, [...(bySize.get(item.size.value) ?? []), item.file]);
    }
  }
  return [...bySize.entries()].filter(([, list]) => list.length > 1);
};

/** Find byte-identical duplicate groups by size and SHA-256. */
export const runDupes = Effect.fn("runDupes")(function* (options: DupesOptions) {
  const path = yield* Path.Path;
  const walked = yield* walkTree(options.root, options.records, options.includeRecords);
  const sized = yield* Effect.forEach(walked.files, (file) =>
    fileSize(file).pipe(Effect.map((size) => ({ file, size }))),
  );
  const nested = yield* Effect.forEach(groupBySize(sized, options.minSize), ([size, files]) =>
    hashGroup(size, files),
  );
  const groups = nested
    .flat()
    .toSorted(
      (left, right) =>
        right.size - left.size || (left.members[0] ?? "").localeCompare(right.members[0] ?? ""),
    );
  yield* Console.log(
    `scanned: ${String(walked.files.length)} files under ${options.root}\nresult: ${String(groups.length)} byte-identical duplicate groups`,
  );
  yield* Effect.forEach(
    groups.entries(),
    ([index, group]) =>
      Console.log(
        `\n[${String(index + 1)}] ${humanSize(group.size)} x${String(group.members.length)}  sha256 ${group.hash.slice(0, HASH_PREVIEW_LENGTH)}\n${group.members.map((member) => `    ${path.relative(options.root, member)}`).join("\n")}`,
      ),
    { discard: true },
  );
});

const bucketByStem = (
  files: readonly string[],
  path: Path.Path,
): readonly (readonly string[])[] => {
  const buckets = new Map<string, string[]>();
  for (const file of files) {
    const stem = normalizeStem(path.basename(file));
    if (stem.length > 0) {
      const key = `${path.dirname(file)}\0${stem}`;
      buckets.set(key, [...(buckets.get(key) ?? []), file]);
    }
  }
  return [...buckets.values()].filter((members) => members.length > 1);
};

/** Report same-name, differing-byte version clusters. */
export const runVersions = Effect.fn("runVersions")(function* (
  root: string,
  records: string,
  includeRecords: boolean,
) {
  const path = yield* Path.Path;
  const walked = yield* walkTree(root, records, includeRecords);
  const clusters = yield* Effect.forEach(bucketByStem(walked.files, path), (members) =>
    Effect.forEach(members, (file) => sha256File(file).pipe(Effect.option)).pipe(
      Effect.map((hashes) => {
        const unreadable = hashes.some((item) => item._tag === "None");
        const unique = new Set(
          hashes.flatMap((item) => (item._tag === "Some" ? [item.value] : [])),
        );
        return { differs: unreadable || unique.size > 1, members: members.toSorted() };
      }),
    ),
  );
  const differing = clusters.filter((item) => item.differs);
  yield* Console.log(
    `scanned: ${String(walked.files.length)} files under ${root}\nsame-name clusters with differing bytes (versions, keep both): ${String(differing.length)}`,
  );
  yield* Effect.forEach(
    differing,
    ({ members }) =>
      Console.log(
        `  [${String(members.length)}] ${path.relative(root, path.dirname(members[0] ?? root)) || "."}/${normalizeStem(path.basename(members[0] ?? ""))}`,
      ),
    { discard: true },
  );
  yield* Console.log(
    `\nsame-name clusters that are byte-identical (see dupes): ${String(clusters.length - differing.length)}`,
  );
});
