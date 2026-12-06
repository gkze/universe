#!/usr/bin/env bun
/**
 * Give every command the tools mise installs for this device a man page, in
 * one directory, which packages/shell's environment puts first on MANPATH.
 *
 * macOS's `man` finds a tool's pages only beside a PATH directory named
 * `bin`, so most mise tools' pages go unseen (conda's `.mise-bins`, archives
 * unpacked as they ship) and `man git` shows the system's older page. Nothing
 * is declared. Each command gets the first of:
 *
 * 1. a page its tool ships, in a `man/man<N>/` tree or loose (`doc/rg.1`);
 * 2. a page another mise tool supplies for it (eza's, from its release's
 *    separate man archive);
 * 3. the page of a command it's another name for (`awk`, `gawk`);
 * 4. a page help2man writes from its `--help`;
 * 5. the page of the command it's a part of (`git-credential` for
 *    `git-credential-osxkeychain`, which prints no help).
 *
 * Pages count only when named after a command (see man-page-rules.ts), which
 * drops those of the dependencies a conda environment carries (krb5's
 * `kinit.1` beside openssh) that would otherwise shadow the system's.
 *
 * mise itself isn't one of its tools: its page is rendered from its usage spec
 * into `share/man` beside the `bin` directory it's in (mise-man-page.ts).
 *
 * Each run builds the directory afresh and swaps it in; help2man's pages are
 * cached beside it. It also writes `.inputs`, the files whose change makes the
 * output stale (mise's binary among them), which .zshrc checks to rerun this
 * script in the background.
 *
 * Usage: man-pages.ts [output-dir]
 */
import * as Atomic from "@universe/effect-bun/Atomic";
import * as Script from "@universe/effect-bun/Script";
import { Argument, Command } from "effect/cli";
import { Array, Config, Console, Effect, FileSystem, Option, Path } from "effect";
import { Mise, MiseError, configDir, inputsFile, inputsOf, xdg } from "#mise";
import { aliases, missing, parents } from "#man-page-coverage";
import { commandsOf, pagesOf, tools } from "#man-page-sources";
import { generated } from "#help2man";
import { merge } from "#man-page-rules";
import { writeMisePage } from "#mise-man-page";

/** How many tools are searched at once. */
const concurrency = 8;

/** A page's place (`man1/rg.1`) and the file it links to. */
type Links = ReadonlyMap<string, { readonly target: string }>;

/** Make the directory `dir` holding links to `pages` and optional `inputs` listed in `.inputs`. */
const build = Effect.fn("build")(function* (
  dir: string,
  pages: Links,
  inputs: Option.Option<readonly string[]>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.remove(dir, { recursive: true, force: true });
  yield* Effect.forEach(
    Array.dedupe([dir, ...[...pages.keys()].map((key) => path.join(dir, path.dirname(key)))]),
    (section) => fs.makeDirectory(section, { recursive: true }),
    { discard: true },
  );
  yield* Effect.forEach(pages, ([key, { target }]) => fs.symlink(target, path.join(dir, key)), {
    concurrency: "unbounded",
    discard: true,
  });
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
        new MiseError({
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

/**
 * Build the man directory into a versioned sibling of `outDir` from `pages`,
 * optionally listing `inputs` in `.inputs`, and atomically point `outDir` at it.
 */
export const write = Effect.fn("write")(function* (job: {
  readonly pages: Links;
  readonly inputs?: readonly string[];
  readonly outDir: string;
}) {
  const path = yield* Path.Path;
  const outDir = path.resolve(job.outDir);
  const nonce = yield* Effect.sync(() => crypto.randomUUID());
  const fresh = `${outDir}.${String(process.pid)}.${nonce}`;
  yield* build(fresh, job.pages, Option.fromUndefinedOr(job.inputs)).pipe(
    Effect.onError(() => removeStaging(fresh)),
  );
  yield* swapInto(fresh, outDir);
});

/** The pages the tools mise selects in `home` ship or supply, and every command they put on PATH. */
const shipped = Effect.fn("shipped")(function* (home: string) {
  const found = yield* tools(home);
  const commands = yield* Effect.forEach(found, commandsOf, { concurrency });
  const all = new Set(commands.flat().map(({ name }) => name));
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
    messages: [...dropped, ...failures],
    tools: found.length,
  };
});

/**
 * Fill in the pages `found` lacks, in order: aliases, help2man (cached in
 * `cacheDir`), then the page of the command each is a part of.
 */
const complete = Effect.fn("complete")(function* (
  found: Effect.Success<ReturnType<typeof shipped>>,
  home: string,
  cacheDir: string,
) {
  const names = found.executables.map(({ name }) => name);
  const linked = new Map([...found.pages, ...aliases(found.pages, found.executables)]);
  const lacking = new Set(missing(names, linked.keys()));
  const written = yield* generated({
    home,
    cacheDir,
    requests: found.executables.filter(({ name }) => lacking.has(name)),
  });
  const documented = new Map([
    ...linked,
    ...[...written.pages].map(([name, target]) => [`man1/${name}.1`, { target }] as const),
  ]);
  const undocumented = missing(names, documented.keys());
  const pages = new Map([...documented, ...parents(documented, undocumented)]);
  const without = missing(names, pages.keys());
  return {
    pages,
    without,
    generated: written.pages.size,
    failures: written.failures
      .filter(({ name }) => without.includes(name))
      .map(({ name, message }) => `${name}: ${message}`),
  };
});

/**
 * Give every command of the tools mise selects in `home` a page in `outDir`,
 * with help2man's cached in `cacheDir`, listing `configDir`'s files as the
 * inputs. A tool or command that fails is reported and skipped.
 */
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
    Effect.map(({ inputs }) => ({ inputs, messages: [] })),
    Effect.catch(({ message }) =>
      Effect.succeed({ inputs: [], messages: [`mise's own page: ${message}`] }),
    ),
  );
  const hasFailures =
    Array.isReadonlyArrayNonEmpty(found.failures) ||
    Array.isReadonlyArrayNonEmpty(failures) ||
    Array.isReadonlyArrayNonEmpty(own.messages) ||
    Array.isReadonlyArrayNonEmpty(without);
  const inputs = hasFailures ? undefined : [...(yield* inputsOf(job.configDir, [])), ...own.inputs];
  yield* write({
    pages,
    ...(inputs === undefined ? {} : { inputs }),
    outDir: job.outDir,
  });
  return {
    messages: [...found.messages, ...failures, ...own.messages],
    missing: without,
    summary: `${String(pages.size)} pages for ${String(found.tools)} tools in ${job.outDir} (${String(fromHelp)} from help2man)`,
  };
});

/** Where pages go unless the command line says: `$XDG_CACHE_HOME/man`. */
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
    yield* Effect.forEach(result.messages, (message) => Console.error(`man-pages: ${message}`));
    yield* Console.error(`man-pages: ${result.summary}`);
    yield* Array.isArrayNonEmpty(result.missing)
      ? new MiseError({ message: `no page for: ${result.missing.join(" ")}` })
      : Effect.void;
  }),
).pipe(
  Command.withDescription("Give every command of mise's tools a man page, in one directory"),
  Command.provide(Mise.layer),
);

Script.main(import.meta, command);
