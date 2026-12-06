/**
 * Read the completions.toml files packages declare beside their mise.toml:
 * which command gets which zsh completion, and from where. zsh-completions.ts
 * writes them; see packages/shell/completions.toml for the format.
 */
import { Array, Effect, FileSystem, Path, Record, Schema } from "effect";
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
const Shipped = Schema.Struct({
  tool: Schema.String,
  file: Schema.String,
  bashcompinit: Schema.optionalKey(Schema.Boolean),
});
export type Shipped = typeof Shipped.Type;

/**
 * A completion a command prints: `run`, with `env` on top of the inherited
 * variables, and `sourced` for a script meant to be sourced, which defines
 * `_<command>` and binds it with a `compdef` call instead of opening with
 * `#compdef`.
 */
const Printed = Schema.Struct({
  run: Schema.NonEmptyArray(Schema.String),
  env: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  sourced: Schema.optionalKey(Schema.Boolean),
});

export type Printed = typeof Printed.Type;

/** One command's completion source: exactly one of the two forms. */
const Source = Schema.Union([Shipped, Printed]);

const Declarations = Schema.Struct({
  include: Schema.optionalKey(Schema.Array(Schema.String)),
  commands: Schema.optionalKey(Schema.Record(CommandName, Source)),
});

// An unknown key is an error, so a typo or a source mixing both forms is caught.
const decode = Schema.decodeUnknownEffect(Declarations, { onExcessProperty: "error" });

/** A command to complete; the directory of `declaredIn` holds the mise config that resolves it. */
export type Entry = {
  readonly command: string;
  readonly source: typeof Source.Type;
  readonly declaredIn: string;
};

/** What has been read so far. */
type Collected = { readonly entries: readonly Entry[]; readonly files: readonly string[] };

const nothing = (): Collected => ({ entries: [], files: [] });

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
    entries: Record.toEntries(commands).map(([command, source]): Entry => ({
      command,
      source,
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
  const packages = yield* fs.readDirectory(confD).pipe(Effect.orElseSucceed(Array.empty<string>));
  const candidates = [configDir, ...packages.toSorted().map((name) => path.join(confD, name))];
  const declared = yield* Effect.filter(
    candidates.map((dir) => path.join(dir, "completions.toml")),
    fs.exists,
  );
  return yield* Effect.forEach(declared, fs.realPath);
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
      if (seen.files.includes(file)) {
        return seen;
      }
      const { entries, includes } = yield* parse(file, yield* fs.readFileString(file));
      return yield* Effect.reduce(
        includes,
        (): Collected => ({ entries: [...seen.entries, ...entries], files: [...seen.files, file] }),
        read,
      );
    });
  const collected = yield* Effect.reduce(roots, nothing, read);
  yield* assertUnique(collected.entries);
  return collected;
});
