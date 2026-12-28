/**
 * Write the zsh completions packages declare in completions.toml as
 * autoloadable
 * `_<command>` files in one directory (first on fpath). Printed completions are
 * stamped in `.stamps.json` and only rerun when their binary or declaration
 * changes; undeclared completions are removed and `.inputs` records staleness.
 *
 * Usage: universe shell zsh-completions [output-dir]
 */
import { Argument, Command } from "effect/cli";
import {
  Array,
  Config,
  Console,
  Effect,
  FileSystem,
  HashSet,
  Match,
  Option,
  Path,
  Record,
  Schema,
} from "effect";
import { CompletionsError, collect, discover } from "#CompletionsConfig";
import type { Entry, Printed, Shipped, Source } from "#CompletionsConfig";
import { Mise, cacheFiles, configDir, inputsFile, inputsOf, xdg } from "#Mise";
import { binding, normalize } from "#CompletionFormat";
import { StagedFile } from "effected/files/StagedFile";
import { ensureDirectory } from "#CacheOutput";
import { nodeProcessLiveness } from "effected/commands/node-sync";

const concurrency = 8;

const printed = (dir: string, source: Printed) =>
  Mise.use((mise) => mise.exec(dir, source.run, source.env));

/** Read the shipped completion matching a tool's glob in `dir`. */
const shipped = Effect.fn("shipped")(function* (dir: string, source: Shipped) {
  const mise = yield* Mise;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* mise.where(dir, source.tool);
  const matches = yield* fs.glob(source.file, { root });
  const match = yield* matches.length === 1 && matches[0] !== undefined
    ? Effect.succeed(matches[0])
    : Effect.fail(
        new CompletionsError({
          message: `${source.file} matched ${String(matches.length)} files in ${root}, not 1`,
        }),
      );
  return yield* fs.readFileString(path.join(root, match));
});

/** Output file recording the inputs for each printed completion. */
export const stampsFile = ".stamps.json";

const Stamps = Schema.Record(Schema.String, Schema.String);
type Stamps = typeof Stamps.Type;
const StampsJson = Schema.fromJsonString(Stamps);
const decodeStamps = Schema.decodeUnknownEffect(StampsJson);
const encodeStamps = Schema.encodeEffect(StampsJson);

const StampPayload = Schema.Struct({
  real: Schema.String,
  run: Schema.NonEmptyArray(Schema.String),
  env: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  format: Schema.Literals(["autoload", "sourced"]),
});
const encodeStamp = Schema.encodeEffect(Schema.fromJsonString(StampPayload));

const sortedRecord = (entries: readonly (readonly [string, string])[]): Record<string, string> =>
  Record.fromEntries(entries.toSorted(([first], [second]) => first.localeCompare(second)));

/** Stamp for a printed completion: resolved binary and declaration. */
const stampOf = Effect.fn("stampOf")(function* (dir: string, source: Printed) {
  const fs = yield* FileSystem.FileSystem;
  const mise = yield* Mise;
  return yield* mise.which(dir, source.run[0]).pipe(
    Effect.flatMap(fs.realPath),
    Effect.flatMap((real) =>
      encodeStamp({
        real,
        run: source.run,
        ...(source.env === undefined ? {} : { env: sortedRecord(Record.toEntries(source.env)) }),
        format: source.format,
      }),
    ),
    Effect.option,
  );
});

const produce = (dir: string, command: string, source: Source) =>
  Match.valueTags(source, {
    Binding: ({ target }) => Effect.succeed(binding(command, target)),
    Local: ({ file }) =>
      FileSystem.FileSystem.use((fs) => fs.readFileString(file)).pipe(
        Effect.map((completion) => normalize(completion, command)),
      ),
    Printed: (entry) =>
      printed(dir, entry).pipe(
        Effect.map((completion) => normalize(completion, command, entry.format)),
      ),
    Shipped: (entry) =>
      shipped(dir, entry).pipe(
        Effect.map((completion) => normalize(completion, command, entry.format)),
      ),
  }).pipe(Effect.flatMap(Effect.fromResult));

/** Write one completion unless its stamp matches `previous`. */
const write = Effect.fn("write")(function* (outDir: string, previous: Stamps, entry: Entry) {
  const { command, dir, source } = entry;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(outDir, `_${command}`);
  return yield* Effect.gen(function* () {
    const stamp = yield* Match.valueTags(source, {
      Binding: () => Effect.succeed(Option.none<string>()),
      Local: () => Effect.succeed(Option.none<string>()),
      Printed: (printedSource) => stampOf(dir, printedSource),
      Shipped: () => Effect.succeed(Option.none<string>()),
    });
    const current = Option.isSome(stamp) && previous[command] === stamp.value;
    if (!(current && (yield* fs.exists(file)))) {
      const text = yield* produce(dir, command, source);
      yield* StagedFile.cache(file, text, nodeProcessLiveness);
    }
    return Option.map(stamp, (value) => [command, value] as const);
  }).pipe(
    Effect.mapError(({ message }) => new CompletionsError({ message: `${command}: ${message}` })),
  );
});

const readStamps = (file: string) =>
  FileSystem.FileSystem.use((fs) => fs.readFileString(file)).pipe(
    Effect.flatMap(decodeStamps),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed<Stamps>({})),
    Effect.catchTag("SchemaError", (error) =>
      Console.error(`zsh-completions: ignoring malformed ${file} (${error.message})`).pipe(
        Effect.as<Stamps>({}),
      ),
    ),
  );

const writeStamps = Effect.fn("writeStamps")(function* (
  file: string,
  stamps: readonly Option.Option<readonly [string, string]>[],
) {
  const text = yield* encodeStamps(sortedRecord(Array.getSomes(stamps)));
  yield* StagedFile.cache(file, text, nodeProcessLiveness);
});

/**
 * The output files to remove: completions for commands no longer declared,
 * and temporary files a killed run left behind.
 * @param existing - The names of the files in the output directory.
 * @param commands - Every declared command.
 * @returns The names to remove.
 */
export const stale = (existing: readonly string[], commands: readonly string[]): string[] => {
  const wanted = HashSet.fromIterable(commands.map((command) => `_${command}`));
  return existing.filter((name) => name.startsWith("_") && !HashSet.has(wanted, name));
};

const syncInputs = Effect.fn("syncInputs")(function* (
  outDir: string,
  inputs: readonly string[],
  hasFailures: boolean,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(outDir, inputsFile);
  yield* hasFailures
    ? fs.remove(file, { force: true })
    : StagedFile.cache(file, inputs.map((entry) => `${entry}\n`).join(""), nodeProcessLiveness);
});

/** Write completions into `outDir`, prune stale files, record `.inputs`. */
export const generate = Effect.fn("generate")(function* ({
  entries,
  inputs,
  outDir,
}: {
  readonly entries: readonly Entry[];
  readonly inputs: readonly string[];
  readonly outDir: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* ensureDirectory(outDir);
  const stamps = path.join(outDir, stampsFile);
  const previous = yield* readStamps(stamps);
  const [written, failures] = yield* Effect.partition(
    entries,
    (entry) => write(outDir, previous, entry),
    { concurrency },
  );
  yield* writeStamps(stamps, written);
  yield* Effect.forEach(
    stale(
      yield* cacheFiles(outDir),
      entries.map((entry) => entry.command),
    ),
    (name) => fs.remove(path.join(outDir, name), { force: true }),
    { concurrency: "unbounded", discard: true },
  );
  yield* syncInputs(outDir, inputs, Array.isArrayNonEmpty(failures));
  return failures;
});

const defaultOutDir = xdg("XDG_CACHE_HOME", ".cache").pipe(
  Config.map((dir) => `${dir}/zsh/completions`),
);

/** The `zsh-completions` subcommand, mounted by `#Cli`. */
export const command = Command.make(
  "zsh-completions",
  {
    outDir: Argument.Directory("output-dir").pipe(
      Argument.withDescription("Where the completions go"),
      Argument.withFallbackConfig(defaultOutDir),
    ),
  },
  Effect.fn(function* ({ outDir }) {
    const from = yield* configDir;
    const { entries, files } = yield* discover(from).pipe(Effect.flatMap(collect));
    const failures = yield* generate({ entries, inputs: yield* inputsOf(from, files), outDir });
    yield* Effect.forEach(failures, ({ message }) => Console.error(`zsh-completions: ${message}`), {
      discard: true,
    });
    const summary = `wrote ${String(entries.length - failures.length)} of ${String(entries.length)} to ${outDir}`;
    yield* Array.isArrayNonEmpty(failures)
      ? new CompletionsError({ message: summary })
      : Console.error(`zsh-completions: ${summary}`);
  }),
).pipe(
  Command.withDescription("Write the zsh completions packages declare"),
  Command.provide(Mise.layer),
);
