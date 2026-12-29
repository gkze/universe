/**
 * Point every tool at the Catppuccin flavor for the macOS appearance: link
 * <dir>/current to the latte directory (light) or the frappe one (dark), and
 * surgically update the theme key in runtime-mutated coding-agent configs
 * (`$CODEX_HOME/config.toml`, `$CLAUDE_CONFIG_DIR/settings.json` and
 * `$CLAUDE_CONFIG_DIR/.claude.json`, falling back to the legacy `~/.codex` /
 * `~/.claude` / `~/.claude.json` locations) when present.
 */
import { Argument, Command } from "effect/cli";
import {
  Array as Arr,
  Config,
  Console,
  Effect,
  FileSystem,
  Option,
  Path,
  Record as Rec,
  Result,
  Schema,
  Struct,
} from "effect";
import { AtomicFile, AtomicFileChangedError } from "effected/files/AtomicFile";
import { ChildProcess } from "effect/process";
import { ExternalSchema } from "effected/engine/schema/ExternalSchema";
import { Run } from "effected/commands/Run";
import { StagedFile } from "effected/files/StagedFile";
import { Toml } from "effect/encoding";

/** The flavor settings for each macOS appearance. */
const flavors = {
  light: {
    dir: "latte",
    codexTheme: "catppuccin-latte",
    claudeTheme: "custom:catppuccin-latte",
  },
  dark: {
    dir: "frappe",
    codexTheme: "catppuccin-frappe",
    claudeTheme: "custom:catppuccin-frappe",
  },
} as const;

type Appearance = keyof typeof flavors;

const jsonIndent = 2;
const tuiHeader = /^\s*\[tui\]\s*(?:#.*)?$/u;
const sectionHeader = /^\s*\[/u;
const themeAssignment = /^\s*theme\s*=/u;

const PlainRecord = Schema.Record(Schema.String, Schema.Unknown).pipe(
  Schema.check(Schema.makeFilter((value) => !(value instanceof Date))),
);
const decodePlainRecord = Schema.decodeUnknownOption(PlainRecord);
const isPlainRecord = Schema.is(PlainRecord);

const JsonObject = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown), {
  space: jsonIndent,
});
const decodeJsonObject = Schema.decodeUnknownOption(JsonObject);
const encodeJsonObject = Schema.encodeOption(JsonObject);

const appendTuiSection = (toml: string, themeLine: string): string => {
  const base = toml.endsWith("\n") || toml.length === 0 ? toml : `${toml}\n`;
  const prefix = base.length === 0 || base.endsWith("\n\n") ? base : `${base}\n`;
  return `${prefix}[tui]\n${themeLine}\n`;
};

const replaceInTuiSection = (
  lines: readonly string[],
  bodyStart: number,
  themeLine: string,
): string => {
  const sectionEnd = Arr.findFirstIndex(lines.slice(bodyStart), (line) =>
    sectionHeader.test(line),
  ).pipe(Option.match({ onNone: () => lines.length, onSome: (offset) => bodyStart + offset }));
  return Arr.findFirstIndex(lines.slice(bodyStart, sectionEnd), (line) =>
    themeAssignment.test(line),
  ).pipe(
    Option.match({
      onNone: () => [...lines.slice(0, bodyStart), themeLine, ...lines.slice(bodyStart)].join("\n"),
      onSome: (offset) => {
        const idx = bodyStart + offset;
        return [...lines.slice(0, idx), themeLine, ...lines.slice(idx + 1)].join("\n");
      },
    }),
  );
};

const deepEqual = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) {
    return true;
  }
  if (left instanceof Date && right instanceof Date) {
    return left.getTime() === right.getTime();
  }
  if (Arr.isArray(left) && Arr.isArray(right)) {
    return (
      left.length === right.length && left.every((item, index) => deepEqual(item, right[index]))
    );
  }
  if (isPlainRecord(left) && isPlainRecord(right)) {
    const leftKeys = Rec.keys(left);
    return (
      leftKeys.length === Rec.keys(right).length &&
      leftKeys.every((key) => Object.hasOwn(right, key) && deepEqual(left[key], right[key]))
    );
  }
  return false;
};

const expectedCodexToml = (
  original: unknown,
  theme: string,
): Option.Option<Readonly<Record<string, unknown>>> =>
  Option.gen(function* () {
    const root = yield* decodePlainRecord(original);
    const existingTui = root["tui"] === undefined ? {} : yield* decodePlainRecord(root["tui"]);
    return { ...root, tui: { ...existingTui, theme } };
  });

const rewriteCodexTui = (toml: string, theme: string): string => {
  const normalized = toml.replaceAll("\r\n", "\n");
  const lines = normalized.split("\n");
  const themeLine = `theme = "${theme}"`;
  return Arr.findFirstIndex(lines, (line) => tuiHeader.test(line)).pipe(
    Option.match({
      onNone: () => appendTuiSection(normalized, themeLine),
      onSome: (tuiIndex) => replaceInTuiSection(lines, tuiIndex + 1, themeLine),
    }),
  );
};

/**
 * Load OpenAI Codex's official `config.schema.json` from the mise-pinned
 * `http:codex-config-schema` tool as an Effect `Schema`.
 */
export const loadCodexConfigSchema = Effect.gen(function* () {
  const path = yield* Path.Path;
  const root = yield* Run.text(
    ChildProcess.make("mise", ["where", "http:codex-config-schema"], {
      extendEnv: true,
      stdin: "ignore",
    }),
  );
  return yield* ExternalSchema.fromFile(path.join(root, "config.schema.json"), {
    ignoreExternalRefs: true,
  });
});

const matchesCodexSchema = (value: unknown, codexSchema?: Schema.Codec<unknown>): boolean =>
  codexSchema === undefined || Option.isSome(Schema.decodeUnknownOption(codexSchema)(value));

/**
 * Surgically set `theme = "<theme>"` inside the `[tui]` table of a Codex
 * `config.toml`, preserving all other tables, keys, and comments. Returns
 * `Option.none()` if the input or rewritten output isn't valid TOML, fails
 * `codexSchema` validation, or if anything outside `tui.theme` changed, so
 * malformed or corrupted state is never written.
 *
 * @param toml - Existing `config.toml` text.
 * @param theme - Codex TUI theme name to set.
 * @param codexSchema - Optional official Codex `config.schema.json` Effect Schema.
 * @returns Updated `config.toml` text, or `Option.none()` if invalid.
 */
export const setCodexTuiTheme = (
  toml: string,
  theme: string,
  codexSchema?: Schema.Codec<unknown>,
): Option.Option<string> =>
  Option.gen(function* () {
    const original = yield* Result.getSuccess(Toml.parse(toml));
    if (!matchesCodexSchema(original, codexSchema)) {
      return yield* Option.none<string>();
    }
    const expected = yield* expectedCodexToml(original, theme);
    const updated = rewriteCodexTui(toml, theme);
    const parsed = yield* Result.getSuccess(Toml.parse(updated));
    return yield* Option.some(updated).pipe(
      Option.filter(() => matchesCodexSchema(parsed, codexSchema) && deepEqual(parsed, expected)),
    );
  });

/**
 * Surgically set `"theme"` in a JSON object file (such as Claude Code's
 * `settings.json` or `.claude.json`), preserving every other key.
 * Returns `Option.none()` if the input isn't a valid JSON object so malformed
 * state is never overwritten.
 *
 * @param json - Existing JSON file content.
 * @param theme - Claude Code theme name to set.
 * @returns Updated JSON string, or `Option.none()` if invalid.
 */
export const setClaudeTheme = (json: string, theme: string): Option.Option<string> =>
  decodeJsonObject(json).pipe(
    Option.flatMap((record) => encodeJsonObject({ ...record, theme })),
    Option.map((encoded) => `${encoded}\n`),
  );

const updateFileIfPresent = Effect.fn("updateFileIfPresent")(function* (
  file: string,
  transform: (content: string) => Option.Option<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  // Renaming over a symlink would detach it and could expose a private target.
  const entry = yield* fs.lstat(file).pipe(
    Effect.map(Option.some),
    Effect.catchReason("PlatformError", "NotFound", () =>
      Effect.succeed(Option.none<FileSystem.File.Info>()),
    ),
  );
  if (Option.isNone(entry)) {
    return;
  }
  if (entry.value.type !== "File") {
    yield* Console.error(`catppuccin-flavor: skipping non-regular config ${file}`);
    return;
  }
  const current = yield* fs.readFileString(file);
  yield* Option.match(transform(current), {
    onNone: () => Console.error(`catppuccin-flavor: skipping malformed config ${file}`),
    onSome: (next) =>
      next === current
        ? Effect.void
        : AtomicFile.update(file, (latest) =>
            latest === current
              ? Effect.succeed(next)
              : Effect.fail(new AtomicFileChangedError({ path: file })),
          ).pipe(
            Effect.catchTag("AtomicFileChangedError", () =>
              Console.error(`catppuccin-flavor: skipping concurrently edited config ${file}`),
            ),
          ),
  });
});

type AgentConfigDirs = {
  readonly codexHome?: string | undefined;
  readonly claudeConfigDir?: string | undefined;
};

const agentDir = (key: string) =>
  Config.String(key).pipe(
    Config.withDefault(""),
    Config.map((value) => (value.trim() === "" ? undefined : value)),
  );

/** Update theme keys in Codex and Claude Code config files when present. */
export const syncAgentConfigs = Effect.fn("syncAgentConfigs")(function* (
  home: string,
  appearance: Appearance,
  { codexHome, claudeConfigDir }: AgentConfigDirs = {},
) {
  const path = yield* Path.Path;
  const { codexTheme, claudeTheme } = flavors[appearance];
  const schema = yield* loadCodexConfigSchema;
  const codex = path.join(codexHome ?? path.join(home, ".codex"), "config.toml");
  yield* updateFileIfPresent(codex, (toml) => setCodexTuiTheme(toml, codexTheme, schema));
  const claude = [
    path.join(claudeConfigDir ?? path.join(home, ".claude"), "settings.json"),
    path.join(claudeConfigDir ?? home, ".claude.json"),
  ];
  yield* Effect.forEach(
    claude,
    (file) => updateFileIfPresent(file, (json) => setClaudeTheme(json, claudeTheme)),
    { discard: true },
  );
});

/**
 * Link <dir>/current to the flavor for `appearance`, replacing it in one
 * step so a reader never sees it missing.
 */
export const pointAt = Effect.fn("pointAt")(function* (dir: string, appearance: Appearance) {
  const path = yield* Path.Path;
  yield* StagedFile.symlink(path.join(dir, "current"), flavors[appearance].dir);
});

export const command = Command.make(
  "flavor",
  {
    dir: Argument.Directory("dir").pipe(
      Argument.withDescription("The directory holding the latte and frappe directories"),
    ),
    appearance: Argument.Literals("appearance", Struct.keys(flavors)).pipe(
      Argument.withDescription("The macOS appearance to match"),
    ),
  },
  ({ dir, appearance }) =>
    Effect.gen(function* () {
      yield* pointAt(dir, appearance);
      const home = yield* Config.String("HOME");
      yield* syncAgentConfigs(home, appearance, {
        codexHome: yield* agentDir("CODEX_HOME"),
        claudeConfigDir: yield* agentDir("CLAUDE_CONFIG_DIR"),
      });
    }),
).pipe(Command.withDescription("Point every tool at the Catppuccin flavor for an appearance"));
