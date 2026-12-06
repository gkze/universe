#!/usr/bin/env bun
/**
 * Write the zsh completions packages declare in their completions.toml
 * (read by completions-config.ts) as autoloadable `_<command>` files in one
 * directory, which .zshrc puts first on fpath.
 *
 * Declarations are found in the mise config directory: its own
 * completions.toml and each conf.d/<package>/completions.toml, plus the files
 * those include. A `file` source is a glob relative to `mise where <tool>`; a
 * `run` source is a command that prints the completion. Both resolve through
 * `mise -C <the declaring directory>`, so a repository's local tools work
 * from anywhere.
 *
 * The output directory belongs to this script: completions for commands no
 * longer declared are removed, and a command that fails keeps its previous
 * file. A `run` command runs again only when the file it resolves to or its
 * declaration changes (recorded in `.stamps.json`), not on every run. It also writes `.inputs`, the files whose change makes the output
 * stale, which .zshrc checks to rerun this script in the background.
 *
 * Usage: zsh-completions.ts [output-dir]
 */
import * as Atomic from "@universe/effect-bun/Atomic";
import * as Script from "@universe/effect-bun/Script";
import { Argument, Command } from "effect/cli";
import { Array, Config, Console, Effect, FileSystem, Option, Path, Result, Schema } from "effect";
import { CompletionsError, collect, discover } from "#completions-config";
import type { Entry, Printed, Shipped } from "#completions-config";
import { Mise, configDir, inputsFile, inputsOf, xdg } from "#mise";

/** How many completions are produced at once. */
const concurrency = 8;

// End a completion with a newline, which compinit's line reader expects.
const terminated = (text: string): string => (text.endsWith("\n") ? text : `${text}\n`);

// Escape a string to match literally in a regular expression.
const literal = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);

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
    return invalid(`it starts ${JSON.stringify(trimmed.split("\n", 1)[0])}, not #compdef`);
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

// The completion a command prints through `dir`'s mise config.
const printed = (dir: string, source: Printed) =>
  Mise.use((mise) => mise.run(dir, ["exec", "--", ...source.run], source.env));

/** The completion a tool ships: the one file its glob matches where `dir`'s mise config installed it. */
const shipped = Effect.fn("shipped")(function* (dir: string, source: Shipped) {
  const mise = yield* Mise;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* mise
    .run(dir, ["where", source.tool])
    .pipe(Effect.map((where) => where.trim()));
  const matches = yield* fs.glob(source.file, { root });
  const [match, ...others] = matches;
  if (match === undefined || Array.isArrayNonEmpty(others)) {
    return yield* new CompletionsError({
      message: `${source.file} matched ${String(matches.length)} files in ${root}, not 1`,
    });
  }
  return yield* fs.readFileString(path.join(root, match));
});

/** The file in the output directory recording what each printed completion was made from. */
export const stampsFile = ".stamps.json";

/** Each printed completion's stamp, by command. */
const Stamps = Schema.Record(Schema.String, Schema.String);
type Stamps = typeof Stamps.Type;
const decodeStamps = Schema.decodeUnknownEffect(Schema.fromJsonString(Stamps));

/**
 * What a printed completion is made from: the file its command resolves to
 * (a new version installs a new one) and its declaration. None when mise
 * doesn't install the command (mise itself), which then runs every time.
 * Running a command for its completion can have effects (ykman opens the
 * smartcard reader, which flashes a YubiKey), so it runs only when this
 * changes, not on every regeneration.
 * @param dir - The directory whose mise config resolves the command.
 * @param source - The command, and its extra environment variables.
 * @returns The stamp, if the command is a mise tool's.
 */
const stampOf = (dir: string, source: Printed) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const which = yield* Mise.use((mise) => mise.run(dir, ["which", source.run[0]]));
    return JSON.stringify({ real: yield* fs.realPath(which.trim()), ...source });
  }).pipe(Effect.option);

/**
 * An entry's completion, ready to write.
 * @param dir - The directory whose mise config resolves the command.
 * @param command - The command it completes.
 * @param source - Where the completion comes from.
 * @returns The completion, normalized.
 */
const produce = (dir: string, command: string, source: Entry["source"]) =>
  ("run" in source
    ? printed(dir, source).pipe(
        Effect.map((completion) =>
          normalize(completion, command, source.sourced === true ? "sourced" : "autoload"),
        ),
      )
    : shipped(dir, source).pipe(
        Effect.map((completion) =>
          normalize(
            completion,
            command,
            source.bashcompinit === true ? "bashcompinit" : "autoload",
          ),
        ),
      )
  ).pipe(Effect.flatMap(Effect.fromResult));

/**
 * Write one entry's completion, unless it's printed and its stamp matches
 * `previous`; a failure names the command.
 * @param outDir - The output directory.
 * @param previous - The stamps the last run recorded.
 * @returns Writes an entry's completion as `_<command>`, and gives a printed one's stamp.
 */
const write =
  (outDir: string, previous: Stamps) =>
  ({ command, declaredIn, source }: Entry) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = path.dirname(declaredIn);
      const file = path.join(outDir, `_${command}`);
      const stamp = "run" in source ? yield* stampOf(dir, source) : Option.none<string>();
      const current = Option.isSome(stamp) && previous[command] === stamp.value;
      if (!(current && (yield* fs.exists(file)))) {
        const text = yield* produce(dir, command, source);
        yield* Atomic.replace(file, (temporary) => fs.writeFileString(temporary, text));
      }
      return Option.map(stamp, (value) => [command, value] as const);
    }).pipe(
      Effect.mapError(({ message }) => new CompletionsError({ message: `${command}: ${message}` })),
    );

/**
 * The stamps the last run recorded.
 * @param file - Where they're recorded.
 * @returns Them, or none if the file is missing or unreadable.
 */
const readStamps = (file: string) =>
  FileSystem.FileSystem.use((fs) => fs.readFileString(file)).pipe(
    Effect.flatMap(decodeStamps),
    Effect.orElseSucceed((): Stamps => ({})),
  );

/** Record in `file` the stamps of the entries that have one. */
const writeStamps = Effect.fn("writeStamps")(function* (
  file: string,
  stamps: readonly Option.Option<readonly [string, string]>[],
) {
  const fs = yield* FileSystem.FileSystem;
  const text = JSON.stringify(Object.fromEntries(Array.getSomes(stamps)));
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
  const wanted = new Set(commands.map((command) => `_${command}`));
  return existing.filter((name) => name.startsWith("_") && !wanted.has(name));
};

/**
 * Write every entry's completion into `outDir` (created if missing), remove
 * undeclared ones, and record `inputs`, the files whose change should make
 * the output stale. A printed completion whose stamp is unchanged keeps its
 * file without running its command. A failing entry keeps its previous file
 * and is retried next time; the failures are returned.
 */
export const generate = Effect.fn("generate")(function* (job: {
  readonly entries: readonly Entry[];
  readonly inputs: readonly string[];
  readonly outDir: string;
}) {
  const { entries, inputs, outDir } = job;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(outDir, { recursive: true });
  const stamps = path.join(outDir, stampsFile);
  const [written, failures] = yield* Effect.partition(
    entries,
    write(outDir, yield* readStamps(stamps)),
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
  yield* Array.isArrayNonEmpty(failures)
    ? fs.remove(path.join(outDir, inputsFile), { force: true })
    : Atomic.replace(path.join(outDir, inputsFile), (temporary) =>
        fs.writeFileString(temporary, inputs.map((file) => `${file}\n`).join("")),
      );
  return failures;
});

/** Where completions go unless the command line says: zsh's cache directory. */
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
    yield* Effect.forEach(failures, ({ message }) => Console.error(`zsh-completions: ${message}`));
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
