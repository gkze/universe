#!/usr/bin/env bun
/**
 * Warn about what nothing declares in the directories this repository keeps
 * clean: dotfiles in `$HOME`, and commands in `~/.local/bin` (early on PATH,
 * so a stray there shadows a mise tool). It never deletes.
 *
 * An entry is declared when a `[dotfiles]` entry deploys it or something
 * inside it, or when a package lists it in a var named with the directory's
 * prefix (`home_allow_<name>`, `bin_allow_<name>`), the reason beside it.
 * Both are read from mise, which merges every package the device composes.
 *
 * Usage: guard.ts
 */
import * as Script from "@universe/effect-bun/Script";
import * as Subprocess from "@universe/effect-bun/Subprocess";
import {
  Array,
  Config,
  Console,
  Effect,
  FileSystem,
  Path,
  Predicate,
  Record,
  Schema,
} from "effect";
import { Command } from "effect/cli";

/**
 * A directory kept clean: its path under `$HOME`, how messages name it, the
 * prefix of the vars that allow entries in it, and whether only its hidden
 * entries count.
 */
type Guard = {
  readonly label: string;
  readonly dir: string;
  readonly prefix: string;
  readonly hiddenOnly: boolean;
};

/** The guarded directories. */
export const guards = [
  { label: "$HOME", dir: "", prefix: "home_allow_", hiddenOnly: true },
  { label: "~/.local/bin", dir: ".local/bin", prefix: "bin_allow_", hiddenOnly: false },
] as const satisfies readonly Guard[];

/**
 * The names a directory's allow vars list.
 * @param vars - mise's vars.
 * @param prefix - What the name of an allow var starts with.
 * @returns The space-separated names in every text var named with `prefix`.
 */
export const listed = (
  vars: Readonly<Record<string, unknown>>,
  prefix: string,
): readonly string[] =>
  Record.toEntries(vars).flatMap(([name, value]) =>
    name.startsWith(prefix) && Predicate.isString(value)
      ? value.split(/\s+/u).filter((item) => item !== "")
      : [],
  );

const normalizePath = (value: string): string => {
  const collapsed = value.replaceAll(/\/+/gu, "/");
  return collapsed.length > 1 ? collapsed.replace(/\/$/u, "") : collapsed;
};

/**
 * The entries of a directory that dotfiles deploy.
 * @param targets - The dotfiles' targets, as absolute paths.
 * @param dir - The directory, as an absolute path.
 * @returns The entry of `dir` each target is, or is inside.
 */
export const deployed = (targets: readonly string[], dir: string): readonly string[] => {
  const base = normalizePath(dir);
  const prefix = base === "/" ? "/" : `${base}/`;
  return targets.flatMap((raw) => {
    const target = normalizePath(raw);
    return target.startsWith(prefix) ? Array.take(target.slice(prefix.length).split("/"), 1) : [];
  });
};

/**
 * The entries of a guarded directory that nothing declares.
 * @param guard - The directory's guard.
 * @param entries - The names in the directory.
 * @param declared - The names something declares.
 * @returns The undeclared names the guard counts, sorted.
 */
export const strays = (
  guard: Guard,
  entries: readonly string[],
  declared: ReadonlySet<string>,
): readonly string[] =>
  entries
    .filter((name) => (!guard.hiddenOnly || name.startsWith(".")) && !declared.has(name))
    .toSorted();

/**
 * Each guarded directory under `home` with its undeclared entries, given
 * mise's `vars` and the absolute `targets` of its dotfiles. A directory that
 * doesn't exist has none.
 */
export const check = Effect.fn("check")(function* (job: {
  readonly home: string;
  readonly vars: Readonly<Record<string, unknown>>;
  readonly targets: readonly string[];
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = path.resolve(job.home);
  const targets = job.targets.map((target) => path.normalize(target));
  return yield* Effect.forEach(
    guards,
    Effect.fnUntraced(function* (guard) {
      const dir = path.resolve(home, guard.dir);
      const entries = yield* fs
        .readDirectory(dir)
        .pipe(
          Effect.catchReason("PlatformError", "NotFound", () =>
            Effect.succeed(Array.empty<string>()),
          ),
        );
      const declared = new Set([...listed(job.vars, guard.prefix), ...deployed(targets, dir)]);
      return { label: guard.label, strays: strays(guard, entries, declared) };
    }),
    { concurrency: "unbounded" },
  );
});

/** `mise vars --json`: every var of the merged config. */
const Vars = Schema.Record(Schema.String, Schema.Unknown);

/** `mise dotfiles status --json --verbose`: every entry, with its target as declared (`~/…`). */
const Dotfiles = Schema.Struct({
  files: Schema.Array(Schema.Struct({ target: Schema.String })),
});

/**
 * What `mise <args>` prints, decoded as JSON with `schema`. It runs in
 * `home`: this package's own directory resolves into the repository, whose
 * project config isn't the device's.
 */
const mise = Effect.fn("mise")(function* <Type, Encoded>(
  schema: Schema.Codec<Type, Encoded>,
  args: readonly string[],
  home: string,
) {
  const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(schema));
  return yield* decode(yield* Subprocess.output(["mise", ...args], { cwd: home }));
});

/**
 * A dotfile's target as an absolute path.
 * @param target - The target as mise prints it (`~/…`).
 * @param home - The home directory.
 * @returns `target` with a leading `~` replaced by `home`.
 */
const expand = (target: string, home: string): string =>
  normalizePath(target.replace(/^~(?=\/|$)/u, normalizePath(home)));

/** Query mise for vars and dotfiles in parallel, check guarded directories, and report results. */
export const run = Effect.fn("run")(function* (rawHome: string) {
  const path = yield* Path.Path;
  const home = path.resolve(rawHome);
  const [vars, { files }] = yield* Effect.all(
    [
      mise(Vars, ["vars", "--json"], home),
      mise(Dotfiles, ["dotfiles", "status", "--json", "--verbose"], home),
    ],
    { concurrency: "unbounded" },
  );
  const results = yield* check({
    home,
    vars,
    targets: files.map(({ target }) => expand(target, home)),
  });
  yield* Effect.forEach(
    results,
    ({ label, strays: found }) =>
      Array.isReadonlyArrayNonEmpty(found)
        ? Console.error(`xdg: unexpected entries in ${label}: ${found.join(" ")}`)
        : Console.log(`xdg: ${label} is clean`),
    { discard: true },
  );
  return results;
});

const command = Command.make(
  "guard",
  {},
  Effect.fn(function* () {
    yield* run(yield* Config.String("HOME"));
  }),
).pipe(Command.withDescription("Warn about undeclared entries in $HOME and ~/.local/bin"));

Script.main(import.meta, command);
