/**
 * Read the completions.toml files packages declare beside their mise.toml:
 * which command gets which zsh completion, and from where. ZshCompletions.ts
 * writes them; see packages/shell/completions.toml for the format.
 */
import { Array, Effect, FileSystem, HashMap, HashSet, Option, Path, Record, Schema } from "effect";
import type { PlatformError } from "effect";
import { Toml } from "effect/encoding";

/** A completions.toml is invalid, or a completion can't be produced. */
export class CompletionsError extends Schema.TaggedError<CompletionsError>()("CompletionsError", {
  message: Schema.String,
}) {}

/** A name zsh can autoload a completion for as `_<name>`: a plain filename. */
const CommandName = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^\w[\w.+-]*$/u, { message: "Expected a command name" })),
);

/**
 * A completion the tool ships: `file`, a glob relative to `mise where <tool>`,
 * and `bashcompinit` for a script meant to be sourced that registers the
 * command through zsh's `bashcompinit` `complete` built-in instead of opening
 * with `#compdef`.
 */
const RawShipped = Schema.Struct({
  tool: Schema.String,
  file: Schema.String,
  bashcompinit: Schema.optionalKey(Schema.Boolean),
});

/**
 * A completion a command prints: `run`, with `env` on top of the inherited
 * variables. Set `sourced` if the script only registers its function with
 * `compdef` and needs a first-Tab dispatch, even if it has a header.
 */
const RawPrinted = Schema.Struct({
  run: Schema.NonEmptyArray(Schema.String),
  env: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  sourced: Schema.optionalKey(Schema.Boolean),
});

/**
 * One command's raw completion source from TOML: exactly one source per command.
 */
const RawSource = Schema.Union([
  RawShipped,
  RawPrinted,
  Schema.Struct({ local: Schema.NonEmptyString }),
]);

const FunctionName = Schema.String.pipe(Schema.check(Schema.isPattern(/^_\w[\w.+-]*$/u)));

const Bindings = Schema.Record(FunctionName, Schema.NonEmptyArray(CommandName));

const Declarations = Schema.Struct({
  bindings: Schema.optionalKey(Bindings),
  include: Schema.optionalKey(Schema.Array(Schema.String)),
  commands: Schema.optionalKey(Schema.Record(CommandName, RawSource)),
});

// An unknown key is an error, so a typo or a source mixing forms is
// caught.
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
export type Source =
  | Shipped
  | Printed
  | { readonly _tag: "Local"; readonly file: string }
  | { readonly _tag: "Binding"; readonly target: string };

const toSource = (raw: typeof RawPrinted.Type | typeof RawShipped.Type): Source =>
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

/**
 * A command to complete: `declaredIn` is the file that names it and `dir` the
 * directory mise resolves its tools in.
 */
export type Entry = {
  readonly command: string;
  readonly source: Source;
  readonly declaredIn: string;
  readonly dir: string;
};

/**
 * A completions.toml to start from, and the directory mise resolves its
 * tools in.
 */
export type Root = {
  readonly file: string;
  readonly dir: string;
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
 * includes (resolved beside `file`, its real path). mise resolves the
 * entries' tools in `dir`.
 */
export const parse = Effect.fn("Completions.parse")(function* (
  file: string,
  text: string,
  dir: string,
) {
  const path = yield* Path.Path;
  const {
    commands = {},
    include = [],
    bindings = {},
  } = yield* Effect.fromResult(Toml.parse(text)).pipe(
    Effect.flatMap(decode),
    Effect.mapError((cause) => new CompletionsError({ message: `${file}: ${cause.message}` })),
  );
  return {
    entries: [
      ...Record.toEntries(commands).map(([command, raw]): Entry => ({
        command,
        source:
          "local" in raw
            ? { _tag: "Local", file: path.resolve(path.dirname(file), raw.local) }
            : toSource(raw),
        declaredIn: file,
        dir,
      })),
      ...Record.toEntries(bindings).flatMap(([target, names]) =>
        names.map((command): Entry => ({
          command,
          source: { _tag: "Binding", target },
          declaredIn: file,
          dir,
        })),
      ),
    ],
    includes: include.map((item) => path.resolve(path.dirname(file), item)),
  };
});

/**
 * The completions.toml files the mise config directory (~/.config/mise)
 * declares: its own, then each conf.d entry's in name order, as real paths.
 * Each resolves its tools in the config directory, where they are global and
 * the device's mise.lock pins them. In the package's own directory the same
 * mise.toml is a local config, for which mise doesn't apply the lock's
 * dependency lock (uv.lock) to a pypi: tool: it re-resolves the dependencies,
 * and reinstalls the tool on every run once one of them has a newer release.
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
  return yield* Effect.forEach(
    declared,
    (file) => fs.realPath(file).pipe(Effect.map((real): Root => ({ file: real, dir: configDir }))),
    { concurrency: "unbounded" },
  );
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
 * right after the file that names it: every entry, and every file read. A
 * root's entries resolve in its `dir`, also when another file includes it
 * first; any other included file's resolve in its own directory.
 */
export const collect = Effect.fn("Completions.collect")(function* (roots: readonly Root[]) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const resolved = yield* Effect.forEach(roots, ({ file, dir }) =>
    fs.realPath(file).pipe(Effect.map((real) => [real, dir] as const)),
  );
  const dirs = HashMap.fromIterable(resolved);
  const read = (
    seen: Collected,
    next: string,
  ): Effect.Effect<Collected, CompletionsError | PlatformError.PlatformError, Path.Path> =>
    Effect.gen(function* () {
      const file = yield* fs.realPath(next);
      if (HashSet.has(seen.visited, file)) {
        return seen;
      }
      const { entries, includes } = yield* parse(
        file,
        yield* fs.readFileString(file),
        Option.getOrElse(HashMap.get(dirs, file), () => path.dirname(file)),
      );
      return yield* Effect.reduce(
        includes,
        (): Collected => ({
          entries: [...seen.entries, ...entries],
          files: [
            ...seen.files,
            file,
            ...entries.flatMap(({ source }) => (source._tag === "Local" ? [source.file] : [])),
          ],
          visited: HashSet.add(seen.visited, file),
        }),
        read,
      );
    });
  const collected = yield* Effect.reduce(
    resolved.map(([file]) => file),
    nothing,
    read,
  );
  yield* assertUnique(collected.entries);
  return { entries: collected.entries, files: collected.files };
});
