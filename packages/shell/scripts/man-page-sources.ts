/**
 * What man-pages.ts reads from mise and the install directories: the tools
 * mise selects, the commands each puts on PATH, and the page files each
 * ships (see man-page-rules.ts for which count).
 */
import { Array, Effect, FileSystem, Option, Order, Path, Schema } from "effect";
import type { Executable, Page, Tool } from "#man-page-rules";
import { Mise, MiseError } from "#mise";
import { assign, isCommand, looksLikePage, owns, placeOf, supplies } from "#man-page-rules";

/** `mise ls --current --json`: each tool's selected versions. */
const Listing = Schema.Record(
  Schema.String,
  Schema.Array(
    Schema.Struct({
      version: Schema.String,
      install_path: Schema.String,
      installed: Schema.Boolean,
    }),
  ),
);
const decodeListing = Schema.decodeUnknownEffect(Schema.fromJsonString(Listing));

/** Order installs by tool name, so which tool keeps a shared page is stable. */
const byName = Order.mapInput(Order.String, ({ name }: { readonly name: string }) => name);

/** A file mode's owner-execute bit, as a place value (Oxlint allows no bitwise operators). */
const ownerExecute = 0o100;
/** A mode is binary: a bit is set when its place value's multiple is odd. */
const binary = 2;

/**
 * The tools mise selects in `dir`, with their bin directories. The device's
 * are the ones selected in `$HOME`: from mise's config directory, mise also
 * reads the universe checkout above it (conf.d links into it), whose own
 * tools would override the device's.
 */
export const tools = Effect.fn("tools")(function* (dir: string) {
  const mise = yield* Mise;
  const [listing, binPaths] = yield* Effect.all(
    [
      mise.run(dir, ["ls", "--current", "--json"]).pipe(
        Effect.flatMap(decodeListing),
        Effect.mapError(({ message }) => new MiseError({ message })),
      ),
      mise.run(dir, ["bin-paths"]),
    ],
    { concurrency: "unbounded" },
  );
  const installs = Object.entries(listing).flatMap(([name, versions]) =>
    versions
      .filter(({ installed }) => installed)
      .map(({ version, install_path: installPath }) => ({ name, version, installPath })),
  );
  return assign(
    Array.sort(installs, byName),
    binPaths.split("\n").filter((line) => line !== ""),
  );
});

/** Whether `file` is a regular executable file (following symlinks). */
export const isExecutable = Effect.fn("isExecutable")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.stat(file).pipe(
    Effect.map(
      ({ mode, type }) => type === "File" && Math.trunc(mode / ownerExecute) % binary === 1,
    ),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(false)),
  );
});

/** The executable at `file`, if it's a command (following links). */
const executable = Effect.fn("executable")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const name = path.basename(file);
  const runnable = yield* isExecutable(file);
  return runnable && isCommand(name)
    ? Option.some<Executable>({ name, path: file, real: yield* fs.realPath(file) })
    : Option.none<Executable>();
});

/** The commands a tool puts on PATH: the executables in its bin directories. */
export const commandsOf = Effect.fn("commandsOf")(function* (tool: Tool) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const found = yield* Effect.forEach(tool.binDirs, (dir) =>
    fs.readDirectory(dir).pipe(
      Effect.flatMap((names) =>
        Effect.forEach(names, (name) =>
          executable(path.join(dir, name)).pipe(Effect.orElseSucceed(() => Option.none())),
        ),
      ),
      Effect.orElseSucceed(Array.empty<Option.Option<Executable>>),
    ),
  );
  return Array.dedupeWith(
    Array.getSomes(found.flat()),
    (first, second) => first.name === second.name,
  );
});

/**
 * A tool's pages: the page files under its install directory named after its
 * own commands, or supplied for another tool's.
 */
export const pagesOf = Effect.fn("pagesOf")(function* (job: {
  readonly tool: Tool;
  readonly own: readonly string[];
  readonly all: ReadonlySet<string>;
}) {
  const { tool } = job;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const [ownsPage, suppliesPage] = [owns(job.own), supplies(job.all)];
  const files = yield* fs.glob("**/*", { root: tool.installPath, exclude: ["**/node_modules"] });
  const candidates = files.flatMap((file) =>
    Option.match(placeOf(file), {
      onNone: () => [],
      onSome: (place) => {
        const own = ownsPage(place.name);
        return own || suppliesPage(place.name) ? [{ ...place, file, own }] : [];
      },
    }),
  );
  // A loose name can be a program's, a directory's or data's (`gawk-5.4.2`, `luajit-2.1/`).
  const kept = yield* Effect.filter(candidates, ({ file, loose }) =>
    loose
      ? fs.readFile(path.join(tool.installPath, file)).pipe(
          Effect.map(looksLikePage),
          Effect.orElseSucceed(() => false),
        )
      : Effect.succeed(true),
  );
  // A tree page wins over a loose copy of it.
  const treeFirst = [...kept.filter(({ loose }) => !loose), ...kept.filter(({ loose }) => loose)];
  return Array.dedupeWith(treeFirst, (first, second) => first.key === second.key).map(
    ({ key, file, own }): Page => ({ key, target: path.join(tool.installPath, file), own }),
  );
});
