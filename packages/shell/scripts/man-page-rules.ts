/**
 * Which files under a mise tool's install directory are its man pages, and
 * where `man` looks for each: the rules man-pages.ts applies, without I/O.
 */
import { Array, Option } from "effect";

/**
 * A page: where `man` looks for it (`man1/rg.1`), the file it links to, and
 * whether it's named after the providing tool's own command or another's.
 */
export type Page = { readonly key: string; readonly target: string; readonly own: boolean };

/** A tool mise installed: its name, version, install directory and directories of executables. */
export type Tool = {
  readonly name: string;
  readonly version: string;
  readonly installPath: string;
  readonly binDirs: readonly string[];
};

/** An executable a tool puts on PATH: its name, its path there, and the file it resolves to. */
export type Executable = { readonly name: string; readonly path: string; readonly real: string };

/** A name with a word for an extension (`install.sh`, `agy.123.old`) is a file, not a command. */
const fileName = /\.[A-Za-z]+$/u;

/**
 * Whether an executable in a bin directory is a command: not a script or
 * leftover an archive keeps beside its program (git-lfs's `install.sh`,
 * which `--help` would run as the installer).
 * @param name - The executable's name.
 * @returns Whether it's a command.
 */
export const isCommand = (name: string): boolean => !fileName.test(name);

/** A file that may be a page: its place in a man tree, its name, and whether it was loose. */
export type Place = { readonly key: string; readonly name: string; readonly loose: boolean };

/** A page file: its name, its section (`1`, `3ossl`) and an optional `.gz`. */
const pageFile = /^(?<name>[^/]+)\.(?<section>[1-9n][a-z0-9]*)(?:\.gz)?$/u;
/** A loose page names a plain section (`rg.1`, `infisical.1.gz`), not `hicolor.10`. */
const loosePage = /^[^/]+\.[1-9][a-z]*(?:\.gz)?$/u;
/** A page in a man tree: `…/man/man<N>/<page>`. */
const treePage = /(?:^|\/)man\/man(?<dir>[1-9n])[^/]*\/(?<file>[^/]+)$/u;

/** A command shorter than this claims only pages that follow its name with a separator. */
const shortCommand = 3;

/** What a roff page's first byte is: a request (`.TH`) or a comment (`'\"`). */
const roffStarts = new Set([".".codePointAt(0), "'".codePointAt(0)]);
/** The gzip magic number's two bytes, as the characters of their code points. */
const gzipMagic = "\u001F\u008B";

/**
 * Where `man` looks for a file under a tool's install directory, if it's a page.
 * @param file - The file, relative to the install directory.
 * @returns The page's place in a man tree (`man1/rg.1`), name, and whether it was loose.
 */
export const placeOf = (file: string): Option.Option<Place> => {
  const tree = treePage.exec(file)?.groups;
  if (tree !== undefined) {
    const { dir = "", file: base = "" } = tree;
    const { name, section } = pageFile.exec(base)?.groups ?? {};
    return name !== undefined && section?.startsWith(dir) === true
      ? Option.some({ key: `man${dir}/${base}`, name, loose: false })
      : Option.none();
  }
  const base = file.slice(file.lastIndexOf("/") + 1);
  const { name, section } = pageFile.exec(base)?.groups ?? {};
  return name !== undefined && section !== undefined && loosePage.test(base)
    ? Option.some({ key: `man${section.charAt(0)}/${base}`, name, loose: true })
    : Option.none();
};

/**
 * Whether what follows a command's name in a page's starts with a separator.
 * @param rest - The rest of the page's name.
 * @returns Whether it starts with `-`, `_` or `.`.
 */
const separated = (rest: string) => /^[-_.]/u.test(rest);

/**
 * Whether a page is named after one of a tool's own commands, exactly or
 * with more after it (`git-commit`, `ssh_config`, `gitignore`). Only a
 * separator may follow a command shorter than three letters, so coreutils'
 * `id` doesn't claim `idn2`.
 * @param commands - The tool's executables.
 * @returns Tests a page's name.
 */
export const owns =
  (commands: readonly string[]) =>
  (name: string): boolean =>
    commands.some(
      (command) =>
        name === command ||
        (name.startsWith(command) &&
          (command.length >= shortCommand || separated(name.slice(command.length)))),
    );

/**
 * Whether a tool supplies a page for another tool's command: one shipped
 * apart from its program, as eza's are. The page must be named after the
 * command exactly or with a separator after it (`eza_colors`).
 * @param commands - Every other tool's executables.
 * @returns Tests a page's name.
 */
export const supplies =
  (commands: ReadonlySet<string>) =>
  (name: string): boolean =>
    commands.has(name) ||
    [...name.matchAll(/[-_.]/gu)].some(({ index }) => commands.has(name.slice(0, index)));

/**
 * Whether a file's first bytes are a man page's: roff source, or gzip
 * (`man` decompresses it). Rules out programs and data named like a page
 * (`gawk-5.4.2`, terminfo's `st-0.7`).
 * @param bytes - The file's first bytes.
 * @returns Whether it can be a page.
 */
export const looksLikePage = (bytes: Uint8Array): boolean =>
  roffStarts.has(bytes[0]) ||
  (bytes[0] === gzipMagic.codePointAt(0) && bytes[1] === gzipMagic.codePointAt(1));

/**
 * Whether `dir` is `root` or inside it.
 * @param root - The containing directory.
 * @param dir - The directory to test.
 * @returns Whether `root` contains `dir`.
 */
const within = (root: string, dir: string) => dir === root || dir.startsWith(`${root}/`);

/**
 * Assign each bin directory to the tool installed above it (the deepest
 * install directory that contains it).
 * @param installs - Each tool's name and install directory.
 * @param binDirs - What `mise bin-paths` prints.
 * @returns Each tool with its bin directories.
 */
export const assign = (
  installs: readonly Omit<Tool, "binDirs">[],
  binDirs: readonly string[],
): Tool[] =>
  installs.map(({ name, version, installPath }) => ({
    name,
    version,
    installPath,
    binDirs: binDirs.filter(
      (dir) =>
        within(installPath, dir) &&
        !installs.some(
          (other) =>
            other.installPath !== installPath &&
            within(installPath, other.installPath) &&
            within(other.installPath, dir),
        ),
    ),
  }));

/** The pages kept, by key, with the tool each came from; and why others were dropped. */
export type Merged = {
  readonly pages: ReadonlyMap<string, { readonly tool: string; readonly target: string }>;
  readonly dropped: readonly string[];
};

/** A page in priority order: its key, file and providing tool. */
type Ranked = Page & { readonly tool: string };

/**
 * Combine the tools' pages. A tool's own page wins over one another tool
 * supplies for it; between two of a kind, the first tool's wins, and the
 * other is reported.
 * @param perTool - Each tool's name and pages, in priority order.
 * @returns The pages, and a message for each own page dropped.
 */
export const merge = (
  perTool: readonly { readonly tool: string; readonly pages: readonly Page[] }[],
): Merged => {
  const ranked = perTool.flatMap(({ tool, pages }) =>
    pages.map((page): Ranked => ({ ...page, tool })),
  );
  return Array.reduce(
    [...ranked.filter(({ own }) => own), ...ranked.filter(({ own }) => !own)],
    { pages: new Map<string, Ranked>(), dropped: Array.empty<string>() },
    ({ pages, dropped }, page) => {
      const kept = pages.get(page.key);
      if (kept === undefined) {
        return { pages: new Map([...pages, [page.key, page]]), dropped };
      }
      return kept.own === page.own
        ? {
            pages,
            dropped: [...dropped, `${page.key}: ${page.tool} also has it; ${kept.tool}'s is kept`],
          }
        : { pages, dropped };
    },
  );
};
