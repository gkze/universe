/**
 * The last source of a man page: help2man, which writes one from a
 * command's `--help`. Used for the commands whose tools ship no page. Pages,
 * and failures, are cached by the file each command resolves to, so a command
 * is run once per version; the cache keeps only the commands asked for.
 */
import {
  Array,
  Console,
  Effect,
  FileSystem,
  Filter,
  HashMap,
  HashSet,
  Option,
  Path,
  Schema,
} from "effect";
import { Mise, cacheFiles } from "#Mise";
import { ensureDirectory, entry, refuse } from "#CacheOutput";
import type { Executable } from "#ManPageRules";
import { StagedFile } from "effected/files/StagedFile";
import { nodeProcessLiveness } from "effected/commands/node-sync";

/**
 * Generating a man page with help2man failed, or a cached failure was found.
 */
export class Help2ManError extends Schema.TaggedError<Help2ManError>()("Help2ManError", {
  message: Schema.String,
}) {}

/**
 * Where help2man's page for an executable is cached: named after the file it
 * resolves to, so a new version gets a new page.
 * @param real - The file the executable resolves to.
 * @returns The cached page's file name.
 */
export const generatedName = (real: string): string => `${real.replaceAll("/", "%")}.1`;

/**
 * Where a failed run's message is cached, so a command that can't give a page
 * isn't run again until a new version resolves to a new file. Delete it to
 * retry. A run that timed out isn't cached: it may pass next time.
 * @param real - The file the executable resolves to.
 * @returns The cached failure's file name.
 */
export const failedName = (real: string): string => `${real.replaceAll("/", "%")}.failed`;

/** How many commands help2man runs at once. */
const concurrency = 8;

/**
 * A command to write a page for: what it is, and the version its tool reports
 * to mise.
 */
export type Request = Executable & { readonly version: string };

const cacheFailure = (failed: string, message: string) =>
  StagedFile.cache(failed, message, nodeProcessLiveness).pipe(
    Effect.catch((cacheError) =>
      Console.error(`help2man: failed to cache failure in ${failed}: ${cacheError.message}`),
    ),
  );

/**
 * Run help2man on one command for its page, unless `failed` holds its
 * cached failure; a new failure that didn't time out is cached there.
 * `--version-string` gives help2man the version mise knows, so it never runs
 * `--version`; `--no-discard-stderr` keeps help printed to standard error.
 */
const run = Effect.fn("run")(function* (home: string, request: Request, failed: string) {
  const fs = yield* FileSystem.FileSystem;
  const cachedFailure = yield* fs.readFileString(failed).pipe(
    Effect.map(Option.some),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(Option.none<string>())),
  );
  if (Option.isSome(cachedFailure)) {
    return yield* new Help2ManError({
      message: `${cachedFailure.value} (cached in ${failed})`,
    });
  }
  return yield* Mise.use((mise) =>
    mise.exec(home, [
      "help2man",
      "--no-info",
      "--no-discard-stderr",
      `--version-string=${request.version}`,
      request.path,
    ]),
  ).pipe(
    Effect.tapError((error) =>
      error.reason === "Timeout" ? Effect.void : cacheFailure(failed, error.message),
    ),
  );
});

const cachedPage = Effect.fn("cachedPage")(function* (file: string, failed: string) {
  const cached = yield* entry(file);
  if (Option.exists(cached, (info) => info.type !== "File")) {
    return yield* refuse(file);
  }
  if (Option.exists(yield* entry(failed), (info) => info.type !== "File")) {
    return yield* refuse(failed);
  }
  return cached;
});

/**
 * Write a page from one command's `--help`, unless the cache has it or its
 * failure.
 */
const page = Effect.fn("page")(function* (home: string, cacheDir: string, request: Request) {
  const path = yield* Path.Path;
  const file = path.join(cacheDir, generatedName(request.real));
  const failed = path.join(cacheDir, failedName(request.real));
  const cached = yield* cachedPage(file, failed);
  if (Option.isSome(cached)) {
    return file;
  }
  const text = yield* run(home, request, failed);
  yield* StagedFile.cache(file, text, nodeProcessLiveness);
  return file;
});

/**
 * Fan out per-file results across every request name that resolves to that
 * file.
 * @param requests - All requested commands, including aliases sharing a `real` path.
 * @param entries - Per-`real` results produced by the deduplicated run.
 * @param project - Builds one output entry from a request's `name` and its file's value.
 * @returns One projected entry per request whose `real` path appears in `entries`.
 */
const fanOut = <Value, Out>(
  requests: readonly Request[],
  entries: readonly (readonly [string, Value])[],
  project: (name: string, value: Value) => Out,
): Out[] => {
  const byReal = HashMap.fromIterable(entries);
  return Array.filterMap(
    requests,
    Filter.fromPredicateOption(({ name, real }) =>
      Option.map(HashMap.get(byReal, real), (value) => project(name, value)),
    ),
  );
};

/**
 * Pages for `requests` from help2man, by command name, in `cacheDir`; cached
 * pages no request names are removed.
 * @returns Each command's page, and why each one that failed did.
 */
export const generated = Effect.fn("generated")(function* (job: {
  readonly home: string;
  readonly cacheDir: string;
  readonly requests: readonly Request[];
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const cacheDir = path.resolve(job.cacheDir);
  yield* ensureDirectory(cacheDir);
  // Names for the same file (aliases) share one run.
  const [files, failedByRun] = yield* Effect.partition(
    Array.dedupeWith(job.requests, (first, second) => first.real === second.real),
    (request) =>
      page(job.home, cacheDir, request).pipe(
        Effect.map((file) => [request.real, file] as const),
        Effect.mapError(({ message }) => [request.real, `help2man: ${message}`] as const),
      ),
    { concurrency },
  );
  const wanted = HashSet.fromIterable(
    job.requests.flatMap(({ real }) => [generatedName(real), failedName(real)]),
  );
  yield* Effect.forEach(
    (yield* cacheFiles(cacheDir)).filter(
      (name) => /^%[^/]+\.(?:1|failed)$/u.test(name) && !HashSet.has(wanted, name),
    ),
    (name) =>
      Effect.gen(function* () {
        const file = path.join(cacheDir, name);
        if ((yield* fs.lstat(file)).type === "File") {
          yield* fs.remove(file);
        }
      }),
    { concurrency: "unbounded", discard: true },
  );
  return {
    pages: HashMap.fromIterable(fanOut(job.requests, files, (name, file) => [name, file] as const)),
    failures: fanOut(job.requests, failedByRun, (name, message) => ({ name, message })),
  };
});
