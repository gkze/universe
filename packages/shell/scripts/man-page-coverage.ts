/**
 * Which commands have a man page, and the pages that fill the gaps from
 * another command's: an alias's (`awk` for `gawk`) or a parent's
 * (`git-credential` for `git-credential-osxkeychain`). Without I/O.
 */
import { Array, Filter, HashMap, Option, Order, Record } from "effect";
import type { Executable } from "#man-page-rules";
import { placeOf } from "#man-page-rules";

/**
 * The name a page's place (`man1/rg.1`) is for, read as a man tree's file.
 * @param key - The page's place.
 * @returns The page's command name, if it's a valid page place.
 */
const nameOf = (key: string): Option.Option<string> =>
  Option.map(placeOf(key.replace(/^man(?<dir>[^/]+)\//u, "man/man$<dir>/")), ({ name }) => name);

/**
 * Which pages `keys` hold, by the command each is named after.
 * @param keys - The pages' places (`man1/rg.1`).
 * @returns Each name's places.
 */
const byName = (keys: Iterable<string>): HashMap.HashMap<string, readonly string[]> => {
  const entries = Array.filterMap(
    Array.fromIterable(keys),
    Filter.fromPredicateOption((key) => Option.map(nameOf(key), (name) => ({ key, name }))),
  );
  return HashMap.fromIterable(
    Record.toEntries(Array.groupBy(entries, ({ name }) => name)).map(
      ([name, group]) => [name, group.map(({ key }) => key)] as const,
    ),
  );
};

/**
 * Remap every page belonging to `names.source` so it is filed under `names.target`.
 * @param pages - Existing pages by key.
 * @param named - Existing page keys grouped by command name.
 * @param names - Target and source command names.
 * @returns Entries `[newKey, target]` to add.
 */
const remapPages = <Target>(
  pages: HashMap.HashMap<string, Target>,
  named: HashMap.HashMap<string, readonly string[]>,
  names: { readonly target: string; readonly source: string },
): readonly (readonly [string, Target])[] =>
  Array.filterMap(
    Option.getOrElse(HashMap.get(named, names.source), Array.empty<string>),
    Filter.fromPredicateOption((key) =>
      Option.map(HashMap.get(pages, key), (target) => {
        const [section = "", base = ""] = key.split("/");
        return [`${section}/${names.target}${base.slice(names.source.length)}`, target] as const;
      }),
    ),
  );

/**
 * The commands no page is named after, in any section.
 * @param commands - Every tool's command names.
 * @param keys - The pages' places (`man1/rg.1`).
 * @returns The commands without a page, sorted.
 */
export const missing = (commands: Iterable<string>, keys: Iterable<string>): string[] => {
  const named = byName(keys);
  return Array.sort(
    Array.dedupe(Array.fromIterable(commands)).filter((command) => !HashMap.has(named, command)),
    Order.String,
  );
};

/**
 * Pages for commands that are another name for one with a page (`awk` for
 * `gawk`, `bunx` for `bun`): both resolve to the same file.
 * @param pages - The pages found, by key.
 * @param executables - Every tool's commands.
 * @returns The alias pages to add, by key.
 */
export const aliases = <Target>(
  pages: HashMap.HashMap<string, Target>,
  executables: readonly Executable[],
): HashMap.HashMap<string, Target> => {
  const named = byName(HashMap.keys(pages));
  const byReal = HashMap.fromIterable(
    Record.toEntries(Array.groupBy(executables, ({ real }) => real)),
  );
  return HashMap.fromIterable(
    executables
      .filter(({ name }) => !HashMap.has(named, name))
      .flatMap(({ name, real }) =>
        Option.match(
          Option.flatMap(HashMap.get(byReal, real), (siblings) =>
            Array.findFirst(siblings, (other) => HashMap.has(named, other.name)),
          ),
          {
            onNone: () => [],
            onSome: (source) => remapPages(pages, named, { target: name, source: source.name }),
          },
        ),
      ),
  );
};

/**
 * Pages for commands nothing else documents, from the longest prefix (cut
 * at a `-`) that has one: `git-credential-osxkeychain`, which prints no
 * help, gets `git-credential`'s, which describes the helpers' protocol.
 * @param pages - The pages found, by key.
 * @param commands - The command names still without a page.
 * @returns The pages to add, by key.
 */
export const parents = <Target>(
  pages: HashMap.HashMap<string, Target>,
  commands: readonly string[],
): HashMap.HashMap<string, Target> => {
  const named = byName(HashMap.keys(pages));
  return HashMap.fromIterable(
    commands.flatMap((command) => {
      const prefixes = [...command.matchAll(/-/gu)]
        .map(({ index }) => command.slice(0, index))
        .toReversed();
      return Option.match(
        Array.findFirst(prefixes, (candidate) => HashMap.has(named, candidate)),
        {
          onNone: () => [],
          onSome: (prefix) => remapPages(pages, named, { target: command, source: prefix }),
        },
      );
    }),
  );
};
