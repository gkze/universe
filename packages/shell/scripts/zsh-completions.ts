#!/usr/bin/env bun
/**
 * Write the zsh completions packages declare in completions.toml as autoloadable
 * `_<command>` files in one directory (first on fpath). Printed completions are
 * stamped in `.stamps.json` and only rerun when their binary or declaration
 * changes; undeclared completions are removed and `.inputs` records staleness.
 *
 * Usage: zsh-completions.ts [output-dir]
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
  HashSet,
  Match,
  Option,
  Path,
  Record,
  Result,
  Schema,
} from "effect";
import { CompletionsError, collect, discover } from "#completions-config";
import type { Entry, Printed, Shipped, Source } from "#completions-config";
import { Mise, configDir, inputsFile, inputsOf, xdg } from "#mise";

const concurrency = 8;
const terminated = (text: string): string => (text.endsWith("\n") ? text : `${text}\n`);
const literal = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
const quoteLine = (line: string): string =>
  `"${line.replaceAll("\\", String.raw`\\`).replaceAll('"', String.raw`\"`)}"`;

/** How a completion script expects to be loaded by zsh. */
export type Format = "autoload" | "sourced" | "bashcompinit";

const invalid = (reason: string) =>
  Result.fail(new CompletionsError({ message: `not an autoloadable completion: ${reason}` }));

const wrappers: Record<
  Exclude<Format, "autoload">,
  {
    readonly matches: (command: string) => RegExp;
    readonly requirement: (command: string) => string;
    readonly dispatch: (command: string) => string;
  }
> = {
  sourced: {
    matches: (command) => new RegExp(`(?:^|\\n)[ \\t]*_${literal(command)}[ \\t]*\\(\\)`, "u"),
    requirement: (command) => `a sourced script must define _${command}`,
    dispatch: (command) => `_${command} "$@"`,
  },
  bashcompinit: {
    matches: (command) =>
      new RegExp(`(?:^|\\n)[ \\t]*complete\\b[^\\n]*\\b${literal(command)}\\b`, "u"),
    requirement: (command) => `a bashcompinit script must call complete for ${command}`,
    dispatch: (command) => `[[ $_comps[${command}] != _${command} ]] && eval "$_comps[${command}]"`,
  },
};

/**
 * Make a completion autoloadable: drop leading blank/comment lines before
 * `#compdef`, or wrap a `sourced` / `bashcompinit` script with `#compdef` and
 * a first-Tab dispatch. Reject scripts that don't match or open with `#!`.
 * @param text - The completion as the tool printed or shipped it.
 * @param command - The command the file completes, whose function is `_<command>`.
 * @param format - How the script expects to be loaded.
 * @returns The completion, ready to write as `_<command>`.
 */
export const normalize = (
  text: string,
  command: string,
  format: Format = "autoload",
): Result.Result<string, CompletionsError> => {
  const trimmed = text.replace(/^(?:[ \t]*(?:#(?!compdef|!)[^\n]*)?\n)*/u, "");
  if (trimmed.startsWith("#compdef")) {
    return Result.succeed(terminated(trimmed));
  }
  if (format === "autoload") {
    return invalid(`it starts ${quoteLine(trimmed.split("\n", 1)[0] ?? "")}, not #compdef`);
  }
  if (trimmed.startsWith("#!")) {
    return invalid("script starts with a shebang");
  }
  const wrapper = wrappers[format];
  return wrapper.matches(command).test(trimmed)
    ? Result.succeed(
        terminated(`#compdef ${command}\n${terminated(trimmed)}${wrapper.dispatch(command)}`),
      )
    : invalid(wrapper.requirement(command));
};

const printed = (dir: string, source: Printed) =>
  Mise.use((mise) => mise.exec(dir, source.run, source.env));

/** The completion a tool ships: the one file its glob matches where `dir`'s mise config installed it. */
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

/** The file in the output directory recording what each printed completion was made from. */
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

/** What a printed completion is made from: resolved executable path and declaration. */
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
    Printed: (entry) =>
      printed(dir, entry).pipe(
        Effect.map((completion) => normalize(completion, command, entry.format)),
      ),
    Shipped: (entry) =>
      shipped(dir, entry).pipe(
        Effect.map((completion) => normalize(completion, command, entry.format)),
      ),
  }).pipe(Effect.flatMap(Effect.fromResult));

/** Write one entry's completion unless its stamp matches `previous`; failures name the command. */
const write = Effect.fn("write")(function* (outDir: string, previous: Stamps, entry: Entry) {
  const { command, declaredIn, source } = entry;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dir = path.dirname(declaredIn);
  const file = path.join(outDir, `_${command}`);
  return yield* Effect.gen(function* () {
    const stamp = yield* Match.valueTags(source, {
      Printed: (printedSource) => stampOf(dir, printedSource),
      Shipped: () => Effect.succeed(Option.none<string>()),
    });
    const current = Option.isSome(stamp) && previous[command] === stamp.value;
    if (!(current && (yield* fs.exists(file)))) {
      const text = yield* produce(dir, command, source);
      yield* Atomic.replace(file, (temporary) => fs.writeFileString(temporary, text));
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
  const fs = yield* FileSystem.FileSystem;
  const text = yield* encodeStamps(sortedRecord(Array.getSomes(stamps)));
  yield* Atomic.replace(file, (temporary) => fs.writeFileString(temporary, text));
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
    : Atomic.replace(file, (temporary) =>
        fs.writeFileString(temporary, inputs.map((entry) => `${entry}\n`).join("")),
      );
});

/** Write every entry's completion into `outDir`, prune stale files, and record `.inputs`. */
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
  yield* fs.makeDirectory(outDir, { recursive: true });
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
      yield* fs.readDirectory(outDir),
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

const command = Command.make(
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

Script.main(import.meta, command);
