/** Read-only header and inventory reporting for `org-dir`. */
import { Array, Console, Effect, FileSystem, Option, Path } from "effect";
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
import { fileSize, walkTree } from "#org-dir-guard";

const readDirSafe = (dir: string) =>
  FileSystem.FileSystem.use((fs) => fs.readDirectory(dir)).pipe(
    Effect.orElseSucceed(Array.empty<string>),
  );

/** Print target root, records path, prior passes, and guard warnings. */
export const printHeader = Effect.fn("printHeader")(function* (
  root: string,
  records: string,
  warnings: readonly string[],
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const recDir = path.join(root, records);
  yield* Console.log(`target: ${root}\nrecords: ${recDir}`);
  const passes = yield* readDirSafe(recDir).pipe(
    Effect.flatMap((names) =>
      Effect.filter(names.toSorted(), (name) =>
        name === "quarantine"
          ? Effect.succeed(false)
          : fs.stat(path.join(recDir, name)).pipe(
              Effect.map((info) => info.type === "Directory"),
              Effect.catch(() => Effect.succeed(false)),
            ),
      ),
    ),
  );
  yield* Console.log(
    passes.length > 0
      ? `prior passes (${String(passes.length)}): ${passes.join(", ")}`
      : "prior passes: none recorded here",
  );
  const legacy = yield* readDirSafe(path.join(root, "Archive"));
  if (legacy.some((entry) => entry.endsWith(".moves.tsv"))) {
    yield* Console.log("note: this root keeps pass records in Archive/; pass --records Archive.");
  }
  yield* Effect.forEach(warnings, (warning) => Console.log(`warning: ${warning}`), {
    discard: true,
  });
});

const treeStats = Effect.fn("treeStats")(function* (dir: string, records: string) {
  const walked = yield* walkTree(dir, records, true);
  const sizes = yield* Effect.forEach(walked.files, fileSize);
  let bytes = 0;
  for (const item of sizes) {
    if (item._tag === "Some") {
      bytes += item.value;
    }
  }
  return { bytes, files: walked.files.length, symlinks: walked.symlinks.length };
});

type SubdirOptions = {
  readonly depth: number;
  readonly dir: string;
  readonly level: number;
  readonly records: string;
  readonly root: string;
};

const printSubdirs = (
  options: SubdirOptions,
): Effect.Effect<void, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const stats = yield* treeStats(options.dir, options.records);
    const linkNote = stats.symlinks > 0 ? ` +${String(stats.symlinks)} symlink` : "";
    yield* Console.log(
      `${"  ".repeat(options.level + 1)}${path.relative(options.root, options.dir)}/ ${humanSize(stats.bytes).padStart(SIZE_COL_WIDTH)}  ${String(stats.files).padStart(COUNT_COL_WIDTH)} files${linkNote}`,
    );
    if (options.level + 1 >= options.depth) {
      return;
    }
    const children = (yield* readDirSafe(options.dir))
      .toSorted()
      .filter((name) => !isExcludedName(name));
    yield* Effect.forEach(
      children,
      (name) =>
        Effect.gen(function* () {
          const child = path.join(options.dir, name);
          const stat = yield* fs.lstat(child).pipe(Effect.option);
          if (Option.isSome(stat) && stat.value.type === "Directory") {
            yield* printSubdirs({ ...options, dir: child, level: options.level + 1 });
          }
        }),
      { discard: true },
    );
  });

const classifyKind = (type: FileSystem.File.Type, name: string, records: string) => {
  if (type === "File") {
    return "loose" as const;
  }
  if (type !== "Directory" || name === records) {
    return "skip" as const;
  }
  return isExcludedName(name) ? ("excluded" as const) : ("dir" as const);
};

const classifyOne = Effect.fn("classifyOne")(function* (
  root: string,
  records: string,
  name: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const entry = path.join(root, name);
  const stat = yield* fs.lstat(entry).pipe(Effect.option);
  return {
    entry,
    kind: Option.isNone(stat) ? ("skip" as const) : classifyKind(stat.value.type, name, records),
  };
});

const printHistogram = Effect.fn("printHistogram")(function* (
  files: readonly string[],
  records: string,
) {
  const path = yield* Path.Path;
  const sized = yield* Effect.forEach(files, (file) =>
    fileSize(file).pipe(
      Effect.map((size) => ({
        bytes: size._tag === "Some" ? size.value : 0,
        ext: path.extname(file).toLowerCase() || "(none)",
      })),
    ),
  );
  const grouped = new Map<string, { bytes: number; count: number }>();
  for (const item of sized) {
    const prev = grouped.get(item.ext) ?? { bytes: 0, count: 0 };
    grouped.set(item.ext, { bytes: prev.bytes + item.bytes, count: prev.count + 1 });
  }
  const top = [...grouped.entries()]
    .toSorted((left, right) => right[1].count - left[1].count)
    .slice(0, TOP_EXT_LIMIT);
  yield* Console.log(`\nextensions (live tree, ${records} excluded):`);
  yield* top.length === 0
    ? Console.log("  (none)")
    : Effect.forEach(
        top,
        ([ext, { bytes, count }]) =>
          Console.log(
            `  ${ext.padEnd(EXT_COL_WIDTH)} ${String(count).padStart(EXT_COUNT_WIDTH)} files ${humanSize(bytes).padStart(EXT_SIZE_WIDTH)}`,
          ),
        { discard: true },
      );
});

const printLooseFiles = Effect.fn("printLooseFiles")(function* (loose: readonly string[]) {
  const path = yield* Path.Path;
  yield* Console.log("\nloose files:");
  if (loose.length === 0) {
    yield* Console.log("  (none)");
    return;
  }
  yield* Effect.forEach(
    loose,
    (file) =>
      fileSize(file).pipe(
        Effect.flatMap((size) =>
          Console.log(
            `  ${path.basename(file).padEnd(NAME_COL_WIDTH)} ${(size._tag === "Some" ? humanSize(size.value) : "?").padStart(SIZE_COL_WIDTH)}`,
          ),
        ),
      ),
    { discard: true },
  );
});

const printSignals = Effect.fn("printSignals")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const signals = yield* Effect.filter(PROJECT_MARKERS, (marker) =>
    fs.exists(path.join(root, marker)),
  );
  if (signals.length > 0) {
    yield* Console.log(`\nroot signals: ${signals.join(", ")}`);
  }
});

const printExcludedDirs = Effect.fn("printExcludedDirs")(function* (
  root: string,
  excluded: readonly string[],
) {
  const path = yield* Path.Path;
  if (excluded.length === 0) {
    return;
  }
  yield* Console.log(`\nexcluded directories (skipped, ${String(excluded.length)}):`);
  yield* Effect.forEach(excluded, (dir) => Console.log(`  ${path.relative(root, dir)}/`), {
    discard: true,
  });
});

const printSymlinks = Effect.fn("printSymlinks")(function* (
  root: string,
  symlinks: readonly string[],
) {
  const path = yield* Path.Path;
  if (symlinks.length === 0) {
    return;
  }
  yield* Console.log(`\nsymlinks (skipped, ${String(symlinks.length)}):`);
  yield* Effect.forEach(symlinks, (link) => Console.log(`  ${path.relative(root, link)}`), {
    discard: true,
  });
});

const printTopDirs = Effect.fn("printTopDirs")(function* (
  dirs: readonly string[],
  options: { readonly depth: number; readonly records: string; readonly root: string },
) {
  yield* dirs.length === 0
    ? Console.log("  (none)")
    : Effect.forEach(dirs, (dir) => printSubdirs({ ...options, dir, level: 0 }), {
        discard: true,
      });
});

const printWalkReport = Effect.fn("printWalkReport")(function* (root: string, records: string) {
  const walked = yield* walkTree(root, records, false);
  yield* printSymlinks(root, walked.symlinks);
  yield* printHistogram(walked.files, records);
  yield* printSignals(root);
});

/** Report directory shape, loose files, symlinks, and extension histogram. */
export const runInventory = Effect.fn("runInventory")(function* (
  root: string,
  records: string,
  depth: number,
) {
  const names = (yield* readDirSafe(root)).toSorted().filter((name) => name !== ".DS_Store");
  const classified = yield* Effect.forEach(names, (name) => classifyOne(root, records, name));
  const dirs = classified.filter((item) => item.kind === "dir").map((item) => item.entry);
  const loose = classified.filter((item) => item.kind === "loose").map((item) => item.entry);
  yield* Console.log(
    `\nentries: ${String(names.length)}  dirs: ${String(dirs.length)}  loose files: ${String(loose.length)}\n\ndirectories:`,
  );
  yield* printTopDirs(dirs, { depth, records, root });
  yield* printExcludedDirs(
    root,
    classified.filter((item) => item.kind === "excluded").map((item) => item.entry),
  );
  yield* printLooseFiles(loose);
  yield* printWalkReport(root, records);
});
