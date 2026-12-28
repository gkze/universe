/**
 * Give every command of mise's tools a man page in one directory (first on
 * MANPATH): shipped, supplied, alias, help2man (cached), or parent fallback.
 * mise itself is rendered beside its binary (MiseManPage.ts).
 *
 * Usage: universe shell man-pages [output-dir]
 */
import * as Output from "#ManOutput";
import { Argument, Command } from "effect/cli";
import {
  Array,
  Config,
  Console,
  Effect,
  FileSystem,
  HashMap,
  HashSet,
  Option,
  Path,
  Random,
  Schema,
} from "effect";
import { Mise, configDir, inputsFile, inputsOf, xdg } from "#Mise";
import { aliases, missing, parents } from "#ManPageCoverage";
import { commandsOf, pagesOf, tools } from "#ManPageSources";
import { ensureDirectory, entry, refuse } from "#CacheOutput";
import { merge, pageName } from "#ManPageRules";
import type { Conflict } from "#ManPageRules";
import { generated } from "#Help2man";
import { writeMisePage } from "#MiseManPage";

/** Writing, swapping, or verifying the man-page tree failed. */
export class ManPagesError extends Schema.TaggedError<ManPagesError>()("ManPagesError", {
  message: Schema.String,
}) {}

const concurrency = 8;
const hexRadix = 16;

const uniqueNonce = Effect.all([Random.nextInt, Random.nextInt]).pipe(
  Effect.map(([first, second]) => `${first.toString(hexRadix)}.${second.toString(hexRadix)}`),
);

/** A page's place (`man1/rg.1`) and the file it links to. */
type Links = HashMap.HashMap<string, { readonly target: string }>;

const formatConflict = ({ key, keptTool, droppedTool }: Conflict): string =>
  `${key}: ${droppedTool} also has it; ${keptTool}'s is kept`;

const sectionDirs = (dir: string, pages: Links, path: Path.Path) => {
  const keys = Array.fromIterable(HashMap.keys(pages));
  return Array.dedupe([dir, ...keys.map((key) => path.join(dir, path.dirname(key)))]);
};

/** Create `dir` with symlinks to `pages` and optional `.inputs`. */
const build = Effect.fn("build")(function* (
  dir: string,
  pages: Links,
  inputs: Option.Option<readonly string[]>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  yield* Effect.forEach(
    sectionDirs(dir, pages, path),
    (section) => fs.makeDirectory(section, { recursive: true }),
    { discard: true },
  );
  yield* Effect.forEach(
    HashMap.toEntries(pages),
    ([key, { target }]) => fs.symlink(target, path.join(dir, key)),
    { concurrency: "unbounded", discard: true },
  );
  yield* Option.match(inputs, {
    onNone: () => Effect.void,
    onSome: (files) =>
      fs.writeFileString(path.join(dir, inputsFile), files.map((file) => `${file}\n`).join("")),
  });
});

const swapInto = Effect.fn("swapInto")(function* (fresh: string, outDir: string) {
  const existing = yield* entry(outDir);
  const previous = yield* Output.previousVersion(outDir, fresh, existing);
  yield* Output.publish(outDir, fresh);
  yield* Option.match(previous, {
    onNone: () => Effect.void,
    onSome: Output.removeStaging,
  });
});

/** Build a versioned sibling of `outDir` and atomically swap it in. */
export const write = Effect.fn("write")(function* (job: {
  readonly pages: Links;
  readonly inputs: Option.Option<readonly string[]>;
  readonly outDir: string;
}) {
  const path = yield* Path.Path;
  const outDir = path.resolve(job.outDir);
  const fs = yield* FileSystem.FileSystem;
  if (
    outDir === path.dirname(outDir) ||
    Array.fromIterable(HashMap.keys(job.pages)).some((key) => Option.isNone(pageName(key)))
  ) {
    yield* refuse(outDir);
  }
  yield* ensureDirectory(path.dirname(outDir));
  const fresh = `${outDir}.${yield* uniqueNonce}`;
  yield* fs.makeDirectory(fresh);
  yield* build(fresh, job.pages, job.inputs).pipe(
    Effect.andThen(swapInto(fresh, outDir)),
    Effect.onError(() => Output.removeStaging(fresh)),
  );
});

/** Pages shipped by mise tools in `home`, plus their PATH commands. */
const shipped = Effect.fn("shipped")(function* (home: string) {
  const found = yield* tools(home);
  const commands = yield* Effect.forEach(found, commandsOf, { concurrency });
  const all = HashSet.fromIterable(commands.flat().map(({ name }) => name));
  const [perTool, failures] = yield* Effect.partition(
    Array.zip(found, commands),
    ([tool, own]) =>
      pagesOf({ tool, own: own.map(({ name }) => name), all }).pipe(
        Effect.map((pages) => ({ tool: tool.name, pages })),
        Effect.mapError(({ message }) => `${tool.name}: ${message}`),
      ),
    { concurrency },
  );
  const { pages, dropped } = merge(perTool);
  const executables = Array.zip(found, commands).flatMap(([tool, own]) =>
    own.map((command) => ({ ...command, version: tool.version })),
  );
  return {
    pages,
    executables,
    failures,
    messages: [...dropped.map((conflict) => formatConflict(conflict)), ...failures],
    tools: found.length,
  };
});

const toGeneratedLinks = (written: HashMap.HashMap<string, string>): Links =>
  HashMap.fromIterable(
    HashMap.toEntries(written).map(([name, target]) => [`man1/${name}.1`, { target }] as const),
  );

const withParentPages = (documented: Links, names: readonly string[]): Links => {
  const undocumented = missing(names, HashMap.keys(documented));
  return HashMap.union(documented, parents(documented, undocumented));
};

/** Fill missing pages via aliases, cached help2man, then parents. */
const complete = Effect.fn("complete")(function* (
  found: Effect.Success<ReturnType<typeof shipped>>,
  home: string,
  cacheDir: string,
) {
  const names = found.executables.map(({ name }) => name);
  const linked = HashMap.union(found.pages, aliases(found.pages, found.executables));
  const lacking = HashSet.fromIterable(missing(names, HashMap.keys(linked)));
  const written = yield* generated({
    home,
    cacheDir,
    requests: found.executables.filter(({ name }) => HashSet.has(lacking, name)),
  });
  const documented: Links = HashMap.union(linked, toGeneratedLinks(written.pages));
  const pages = withParentPages(documented, names);
  const without = missing(names, HashMap.keys(pages));
  const withoutSet = HashSet.fromIterable(without);
  return {
    pages,
    without,
    generated: HashMap.size(written.pages),
    failures: written.failures
      .filter(({ name }) => HashSet.has(withoutSet, name))
      .map(({ name, message }) => `${name}: ${message}`),
  };
});

/** Populate `outDir` with man pages for every mise tool in `home`. */
export const generate = Effect.fn("generate")(function* (job: {
  readonly home: string;
  readonly configDir: string;
  readonly outDir: string;
  readonly cacheDir: string;
}) {
  const found = yield* shipped(job.home);
  const {
    pages,
    without,
    generated: fromHelp,
    failures,
  } = yield* complete(found, job.home, job.cacheDir);
  const own = yield* writeMisePage(job.home).pipe(
    Effect.map(({ inputs }) => ({ inputs, messages: Array.empty<string>() })),
    Effect.catch(({ message }) =>
      Effect.succeed({ inputs: Array.empty<string>(), messages: [`mise's own page: ${message}`] }),
    ),
  );
  const hasFailures =
    Array.isReadonlyArrayNonEmpty(found.failures) ||
    Array.isReadonlyArrayNonEmpty(failures) ||
    Array.isReadonlyArrayNonEmpty(own.messages) ||
    Array.isReadonlyArrayNonEmpty(without);
  const inputs = hasFailures
    ? Option.none<readonly string[]>()
    : Option.some([...(yield* inputsOf(job.configDir, [])), ...own.inputs]);
  yield* write({ pages, inputs, outDir: job.outDir });
  return {
    messages: [...found.messages, ...failures, ...own.messages],
    missing: without,
    summary: `${String(HashMap.size(pages))} pages for ${String(found.tools)} tools in ${job.outDir} (${String(fromHelp)} from help2man)`,
  };
});

const defaultOutDir = xdg("XDG_CACHE_HOME", ".cache").pipe(Config.map((dir) => `${dir}/man`));

/** The `man-pages` subcommand, mounted by `#Cli`. */
export const command = Command.make(
  "man-pages",
  {
    outDir: Argument.Directory("output-dir").pipe(
      Argument.withDescription("Where the man pages go"),
      Argument.withFallbackConfig(defaultOutDir),
    ),
  },
  Effect.fn(function* ({ outDir }) {
    const result = yield* generate({
      home: yield* Config.String("HOME"),
      configDir: yield* configDir,
      outDir,
      cacheDir: `${outDir}-generated`,
    });
    yield* Effect.forEach(result.messages, (message) => Console.error(`man-pages: ${message}`), {
      discard: true,
    });
    yield* Console.error(`man-pages: ${result.summary}`);
    yield* Array.isArrayNonEmpty(result.missing)
      ? new ManPagesError({ message: `no page for: ${result.missing.join(" ")}` })
      : Effect.void;
  }),
).pipe(
  Command.withDescription("Give every command of mise's tools a man page, in one directory"),
  Command.provide(Mise.layer),
);
