import { Array, Result } from "effect";

type TomlTable = Readonly<Record<string, unknown>>;
type Cask = { readonly key: string; readonly config: unknown };

const applicationsDir = "~/Applications";
const caskPrefix = "brew-cask:";
const fontCaskPrefix = "brew-cask:font-";
const systemLevel = /#\s*system-level:/iu;
const notFound = -1;

const isTable = (value: unknown): value is TomlTable =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseToml = (text: string): TomlTable | undefined => {
  const parsed = Result.getOrUndefined(
    Result.try({
      try: () => Bun.TOML.parse(text),
      catch: () => "invalid-toml" as const,
    }),
  );
  return isTable(parsed) ? parsed : undefined;
};

const casksIn = (value: unknown): readonly Cask[] => {
  if (!isTable(value)) return [];

  return Array.flatMap(Object.entries(value), ([key, entry]) => {
    const self =
      key.startsWith(caskPrefix) && !key.startsWith(fontCaskPrefix) ? [{ key, config: entry }] : [];
    return Array.appendAll(self, casksIn(entry));
  });
};

const lineOfKey = (lines: readonly string[], key: string): number => {
  const token = `"${key}"`;
  return lines.findIndex((line) => {
    const at = line.indexOf(token);
    if (at === notFound) return false;

    const rest = line.slice(at + token.length).trimStart();
    return rest.startsWith("=") || rest.startsWith("]") || rest.startsWith(".");
  });
};

const precedingBlock = (lines: readonly string[], index: number): string => {
  const start = lines
    .slice(0, index)
    .findLastIndex((prev) => !/^\s*(?:#|\[bootstrap\.packages\])/u.test(prev));
  return lines.slice(start + 1, index).join("\n");
};

/**
 * Find GUI casks missing `appdir = "~/Applications"` or a `# System-level:`
 * note, parsed as TOML so multi-line inline tables and table headers count.
 * @param text - TOML file contents.
 * @returns One-based line numbers of offending cask declarations.
 */
export const missingAppdirLines = (text: string): readonly number[] => {
  const parsed = parseToml(text);
  if (parsed === undefined) return [];

  const lines = text.split("\n");
  return casksIn(parsed).flatMap(({ key, config }) => {
    if (isTable(config) && config["appdir"] === applicationsDir) return [];

    const index = lineOfKey(lines, key);
    if (index === notFound || systemLevel.test(precedingBlock(lines, index))) return [];

    return [index + 1];
  });
};

/**
 * Find the first `npm:` tool declared under `[tools]` in a mise manifest.
 * @param text - TOML file contents.
 * @returns One-based line number of the tool declaration, or -1.
 */
export const npmToolLine = (text: string): number => {
  const parsed = parseToml(text);
  if (parsed === undefined) return notFound;

  const tools = isTable(parsed["tools"]) ? parsed["tools"] : {};
  const key = Object.keys(tools).find((name) => name.startsWith("npm:"));
  if (key === undefined) return notFound;

  const index = lineOfKey(text.split("\n"), key);
  return index === notFound ? notFound : index + 1;
};
