/**
 * Read the completions.toml files packages declare beside their mise.toml:
 * which command gets which zsh completion, and from where. zsh-completions.ts
 * writes them; see packages/shell/completions.toml for the format.
 */
import { Array, Effect, FileSystem, HashSet, Path, Record, Schema } from "effect";
import type { PlatformError } from "effect";
import { Toml } from "effect/encoding";

/** A completions.toml is invalid, or a completion can't be produced. */
export class CompletionsError extends Schema.TaggedError<CompletionsError>()("CompletionsError", {
  message: Schema.String,
}) {}

/** A name zsh can autoload a completion for as `_<name>`: a plain file name. */
const CommandName = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^\w[\w.+-]*$/u, { message: "Expected a command name" })),
);

/**
 * A completion the tool ships: `file`, a glob relative to `mise where <tool>`,
 * and `bashcompinit` for a script meant to be sourced that registers the
 * command through zsh's `bashcompinit` `complete` builtin instead of opening
 * with `#compdef`.
 */
const RawShipped = Schema.Struct({
  tool: Schema.String,
  file: Schema.String,
  bashcompinit: Schema.optionalKey(Schema.Boolean),
});

/**
 * A completion a command prints: `run`, with `env` on top of the inherited
 * variables, and `sourced` for a script meant to be sourced, which defines
 * `_<command>` and binds it with a `compdef` call instead of opening with
 * `#compdef`.
 */
const RawPrinted = Schema.Struct({
  run: Schema.NonEmptyArray(Schema.String),
  env: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  sourced: Schema.optionalKey(Schema.Boolean),
});

/** One command's raw completion source from TOML: exactly one of the two forms. */
const RawSource = Schema.Union([RawShipped, RawPrinted]);

const Declarations = Schema.Struct({
  include: Schema.optionalKey(Schema.Array(Schema.String)),
  commands: Schema.optionalKey(Schema.Record(CommandName, RawSource)),
});

// An unknown key is an error, so a typo or a source mixing both forms is caught.
const decode = Schema.decodeUnknownEffect(Declarations, { onExcessProperty: "error" });

/** A shipped completion source, normalized with its tag and loading format. */
export type Shipped = {
  readonly _tag: "Shipped";
  readonly tool: string;
  readonly file: string;
  readonly format: "autoload" | "bashcompinit";
};

/** A printed completion source, normalized with its tag and loading format. */
export type Printed = {
  readonly _tag: "Printed";
  readonly run: readonly [string, ...string[]];
  readonly env?: Readonly<Record<string, string>>;
  readonly format: "autoload" | "sourced";
};

/** One command's completion source, discriminated by `_tag`. */
export type Source = Shipped | Printed;

const toSource = (raw: typeof RawSource.Type): Source =>
  "run" in raw
    ? {
        _tag: "Printed",
        run: raw.run,
        ...(raw.env === undefined ? {} : { env: raw.env }),
        format: raw.sourced === true ? "sourced" : "autoload",
      }
    : {
        _tag: "Shipped",
        tool: raw.tool,
        file: raw.file,
        format: raw.bashcompinit === true ? "bashcompinit" : "autoload",
      };

/** A command to complete; the directory of `declaredIn` holds the mise config that resolves it. */
export type Entry = {
  readonly command: string;
  readonly source: Source;
  readonly declaredIn: string;
};

/** What has been read so far. */
type Collected = {
  readonly entries: readonly Entry[];
  readonly files: readonly string[];
  readonly visited: HashSet.HashSet<string>;
};

const nothing = (): Collected => ({ entries: [], files: [], visited: HashSet.empty() });

/**
 * Parse one completions.toml: its entries, and the paths of the files it
 * includes (resolved beside `file`, its real path).
 */
export const parse = Effect.fn("Completions.parse")(function* (file: string, text: string) {
  const path = yield* Path.Path;
  const { commands = {}, include = [] } = yield* Effect.fromResult(Toml.parse(text)).pipe(
    Effect.flatMap(decode),
    Effect.mapError((cause) => new CompletionsError({ message: `${file}: ${cause.message}` })),
  );
  return {
    entries: Record.toEntries(commands).map(([command, raw]): Entry => ({
      command,
      source: toSource(raw),
      declaredIn: file,
    })),
    includes: include.map((item) => path.resolve(path.dirname(file), item)),
  };
});

/**
 * The completions.toml files the mise config directory (~/.config/mise)
 * declares: its own, then each conf.d entry's in name order, as real paths.
 */
export const discover = Effect.fn("Completions.discover")(function* (configDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const confD = path.join(configDir, "conf.d");
  const packages = yield* fs
    .readDirectory(confD)
    .pipe(
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(Array.empty<string>())),
    );
  const candidates = [configDir, ...packages.toSorted().map((name) => path.join(confD, name))];
  const declared = yield* Effect.filter(
    candidates.map((dir) => path.join(dir, "completions.toml")),
    fs.exists,
    { concurrency: "unbounded" },
  );
  return yield* Effect.forEach(declared, fs.realPath, { concurrency: "unbounded" });
});

const assertUnique = (entries: readonly Entry[]) =>
  Effect.forEach(
    Record.toEntries(Array.groupBy(entries, (entry) => entry.command)),
    ([command, [first, ...rest]]) =>
      Array.match(rest, {
        onEmpty: () => Effect.void,
        onNonEmpty: ([second]) =>
          Effect.fail(
            new CompletionsError({
              message: `${command} is declared twice: in ${first.declaredIn} and ${second.declaredIn}`,
            }),
          ),
      }),
    { discard: true },
  );

/**
 * Read `roots` and every file they include, each file once and an include
 * right after the file that names it: every entry, and every file read.
 */
export const collect = Effect.fn("Completions.collect")(function* (roots: readonly string[]) {
  const fs = yield* FileSystem.FileSystem;
  const read = (
    seen: Collected,
    next: string,
  ): Effect.Effect<Collected, CompletionsError | PlatformError.PlatformError, Path.Path> =>
    Effect.gen(function* () {
      const file = yield* fs.realPath(next);
      if (HashSet.has(seen.visited, file)) {
        return seen;
      }
      const { entries, includes } = yield* parse(file, yield* fs.readFileString(file));
      return yield* Effect.reduce(
        includes,
        (): Collected => ({
          entries: [...seen.entries, ...entries],
          files: [...seen.files, file],
          visited: HashSet.add(seen.visited, file),
        }),
        read,
      );
    });
  const collected = yield* Effect.reduce(roots, nothing, read);
  yield* assertUnique(collected.entries);
  return { entries: collected.entries, files: collected.files };
});
