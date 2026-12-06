#!/usr/bin/env bun
/**
 * Give every command of mise's tools a man page in one directory (first on
 * MANPATH): shipped, supplied, alias, help2man (cached), or parent fallback.
 * mise itself is rendered beside its binary (mise-man-page.ts).
 *
 * Usage: man-pages.ts [output-dir]
 */
import * as Atomic from "@universe/effect-bun/Atomic";
import * as Script from "@universe/effect-bun/Script";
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
import { Mise, configDir, inputsFile, inputsOf, xdg } from "#mise";
import { aliases, missing, parents } from "#man-page-coverage";
import { commandsOf, pagesOf, tools } from "#man-page-sources";
import type { Conflict } from "#man-page-rules";
import { generated } from "#help2man";
import { merge } from "#man-page-rules";
import { writeMisePage } from "#mise-man-page";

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

/** Make `dir` holding symlinks to `pages` and optional `inputs` listed in `.inputs`. */
const build = Effect.fn("build")(function* (
  dir: string,
  pages: Links,
  inputs: Option.Option<readonly string[]>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.remove(dir, { recursive: true, force: true });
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

const rollbackOld = (old: string, outDir: string, cause: { readonly message: string }) =>
  FileSystem.FileSystem.use((fs) => fs.rename(old, outDir)).pipe(
    Effect.catch((error) =>
      Effect.fail(
        new ManPagesError({
          message: `swap failed (${cause.message}) and rollback failed (${error.message}); previous directory kept at ${old}`,
        }),
      ),
    ),
  );

const removeStaging = (fresh: string) =>
  FileSystem.FileSystem.use((fs) => fs.remove(fresh, { recursive: true, force: true })).pipe(
    Effect.catch((error) =>
      Console.error(`man-pages: failed to remove ${fresh}: ${error.message}`),
    ),
  );

const migrateDirectory = Effect.fn("migrateDirectory")(function* (fresh: string, outDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const old = `${fresh}.old`;
  const freshName = path.basename(fresh);
  yield* fs.rename(outDir, old).pipe(Effect.onError(() => removeStaging(fresh)));
  yield* Atomic.replace(outDir, (temporary) => fs.symlink(freshName, temporary)).pipe(
    Effect.catch((error) =>
      removeStaging(fresh).pipe(
        Effect.andThen(rollbackOld(old, outDir, error)),
        Effect.andThen(Effect.fail(error)),
      ),
    ),
  );
  yield* fs.remove(old, { recursive: true, force: true });
});

const previousLinkTarget = Effect.fn("previousLinkTarget")(function* (
  existing: Option.Option<FileSystem.File.Info>,
  outDir: string,
) {
  if (!Option.exists(existing, (info) => info.type === "SymbolicLink")) {
    return Option.none<string>();
  }
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const parent = path.dirname(outDir);
  return yield* fs.readLink(outDir).pipe(
    Effect.map((target) => Option.some(path.resolve(parent, target))),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(Option.none<string>())),
  );
});

const swapInto = Effect.fn("swapInto")(function* (fresh: string, outDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const existing = yield* fs.lstat(outDir).pipe(
    Effect.map(Option.some),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(Option.none())),
  );
  if (Option.exists(existing, (info) => info.type === "Directory")) {
    yield* migrateDirectory(fresh, outDir);
    return;
  }
  const previousTarget = yield* previousLinkTarget(existing, outDir);
  yield* Atomic.replace(outDir, (temporary) => fs.symlink(path.basename(fresh), temporary)).pipe(
    Effect.onError(() => removeStaging(fresh)),
  );
  yield* Option.match(previousTarget, {
    onNone: () => Effect.void,
    onSome: (previous) =>
      previous === fresh ? Effect.void : fs.remove(previous, { recursive: true, force: true }),
  });
});

/** Build a versioned sibling of `outDir` from `pages` and atomically point `outDir` at it. */
export const write = Effect.fn("write")(function* (job: {
  readonly pages: Links;
  readonly inputs: Option.Option<readonly string[]>;
  readonly outDir: string;
}) {
  const path = yield* Path.Path;
  const outDir = path.resolve(job.outDir);
  const fresh = `${outDir}.${yield* uniqueNonce}`;
  yield* build(fresh, job.pages, job.inputs).pipe(Effect.onError(() => removeStaging(fresh)));
  yield* swapInto(fresh, outDir);
});

/** The pages the tools mise selects in `home` ship or supply, and every command they put on PATH. */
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

/** Fill in pages `found` lacks: aliases, help2man (cached in `cacheDir`), then parent commands. */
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

/** Give every command of the tools mise selects in `home` a page in `outDir`. */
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

const command = Command.make(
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

Script.main(import.meta, command);
