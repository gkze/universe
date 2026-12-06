/**
 * Which commands have a man page, and the pages that fill the gaps from
 * another command's: an alias's (`awk` for `gawk`) or a parent's
 * (`git-credential` for `git-credential-osxkeychain`). Without I/O.
 */
import { Array, Option } from "effect";
import type { Executable } from "#man-page-rules";
import { placeOf } from "#man-page-rules";

/**
 * The name a page's place (`man1/rg.1`) is for, read as a man tree's file.
 * @param key - The page's place.
 * @returns The page's name and place, if it's a page.
 */
const nameOf = (key: string): { readonly key: string; readonly name: string }[] =>
  Option.match(placeOf(key.replace(/^man(?<dir>[^/]+)\//u, "man/man$<dir>/")), {
    onNone: () => [],
    onSome: ({ name }) => [{ key, name }],
  });

/**
 * Which pages `keys` hold, by the command each is named after.
 * @param keys - The pages' places (`man1/rg.1`).
 * @returns Each name's places.
 */
const byName = (keys: Iterable<string>): ReadonlyMap<string, readonly string[]> => {
  const groups = Map.groupBy(
    [...keys].flatMap((key) => nameOf(key)),
    ({ name }) => name,
  );
  return new Map(
    Array.fromIterable(groups).map(([name, entries]) => [name, entries.map(({ key }) => key)]),
  );
};

/**
 * The commands no page is named after, in any section.
 * @param commands - Every tool's command names.
 * @param keys - The pages' places (`man1/rg.1`).
 * @returns The commands without a page, sorted.
 */
export const missing = (commands: Iterable<string>, keys: Iterable<string>): string[] => {
  const named = byName(keys);
  return [...new Set(commands)].filter((command) => !named.has(command)).toSorted();
};

/**
 * Pages for commands that are another name for one with a page (`awk` for
 * `gawk`, `bunx` for `bun`): both resolve to the same file.
 * @param pages - The pages found, by key.
 * @param executables - Every tool's commands.
 * @returns The alias pages to add, by key.
 */
export const aliases = <Target>(
  pages: ReadonlyMap<string, Target>,
  executables: readonly Executable[],
): Map<string, Target> => {
  const named = byName(pages.keys());
  const byReal = Map.groupBy(executables, ({ real }) => real);
  return new Map(
    executables
      .filter(({ name }) => !named.has(name))
      .flatMap(({ name, real }) => {
        const source = (byReal.get(real) ?? []).find((other) => named.has(other.name));
        return source === undefined
          ? []
          : (named.get(source.name) ?? []).flatMap((key) => {
              const target = pages.get(key);
              const [section = "", base = ""] = key.split("/");
              return target === undefined
                ? []
                : [[`${section}/${name}${base.slice(source.name.length)}`, target] as const];
            });
      }),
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
  pages: ReadonlyMap<string, Target>,
  commands: readonly string[],
): Map<string, Target> => {
  const named = byName(pages.keys());
  return new Map(
    commands.flatMap((command) => {
      const prefix = [...command.matchAll(/-/gu)]
        .map(({ index }) => command.slice(0, index))
        .toReversed()
        .find((candidate) => named.has(candidate));
      return prefix === undefined
        ? []
        : (named.get(prefix) ?? []).flatMap((key) => {
            const target = pages.get(key);
            const [section = "", base = ""] = key.split("/");
            return target === undefined
              ? []
              : [[`${section}/${command}${base.slice(prefix.length)}`, target] as const];
          });
    }),
  );
};
