#!/usr/bin/env bun
/**
 * Point every tool at the Catppuccin flavor for the macOS appearance: link
 * <dir>/current to the latte directory (light) or the frappe one (dark), and
 * surgically update the theme key in runtime-mutated coding-agent configs
 * (~/.codex/config.toml and ~/.claude.json) when present.
 *
 * dark-notify runs this at login and on each appearance change, appending the
 * appearance as the last argument.
 *
 * Usage: catppuccin-flavor.ts <dir> <light|dark>
 */
import * as Atomic from "@universe/effect-bun/Atomic";
import * as Script from "@universe/effect-bun/Script";
import { Argument, Command } from "effect/cli";
import {
  Array as Arr,
  Config,
  Console,
  Effect,
  FileSystem,
  Option,
  Path,
  Predicate,
  Result,
  Schema,
  Struct,
} from "effect";
import { Toml } from "effect/encoding";

/** The flavor settings for each macOS appearance. */
const flavors = {
  light: {
    dir: "latte",
    codexTheme: "catppuccin-latte",
    claudeTheme: "light-ansi",
  },
  dark: {
    dir: "frappe",
    codexTheme: "catppuccin-frappe",
    claudeTheme: "dark-ansi",
  },
} as const;

type Appearance = keyof typeof flavors;

const jsonIndent = 2;
const tuiHeader = /^\s*\[tui\]\s*(?:#.*)?$/u;
const sectionHeader = /^\s*\[/u;
const themeAssignment = /^\s*theme\s*=/u;

const JsonObject = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));
const decodeJsonObject = Schema.decodeUnknownOption(JsonObject);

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

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Predicate.isObject(value) && !Arr.isArray(value) && !(value instanceof Date);

const expectedCodexToml = (
  original: unknown,
  theme: string,
): Option.Option<Record<string, unknown>> => {
  if (!isPlainRecord(original)) {
    return Option.none();
  }
  const existingTui = original["tui"];
  if (existingTui !== undefined && !isPlainRecord(existingTui)) {
    return Option.none();
  }
  return Option.some({ ...original, tui: { ...existingTui, theme } });
};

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
 * Surgically set `theme = "<theme>"` inside the `[tui]` table of a Codex
 * `config.toml`, preserving all other tables, keys and comments. Returns
 * `Option.none()` if the input or rewritten output isn't valid TOML or if
 * anything outside `tui.theme` changed, so malformed or corrupted state is
 * never written.
 *
 * @param toml - Existing `config.toml` text.
 * @param theme - Codex TUI theme name to set.
 * @returns Updated `config.toml` text, or `Option.none()` if invalid TOML.
 */
export const setCodexTuiTheme = (toml: string, theme: string): Option.Option<string> => {
  const original = Toml.parse(toml);
  if (Result.isFailure(original)) {
    return Option.none();
  }
  const expected = expectedCodexToml(original.success, theme);
  if (Option.isNone(expected)) {
    return Option.none();
  }
  const updated = rewriteCodexTui(toml, theme);
  const parsed = Toml.parse(updated);
  return Result.isSuccess(parsed) && Bun.deepEquals(parsed.success, expected.value, true)
    ? Option.some(updated)
    : Option.none();
};

/**
 * Surgically set `"theme"` in a JSON object file (such as `~/.claude.json`),
 * preserving every other key. Returns `Option.none()` if the input isn't a
 * valid JSON object so malformed state is never overwritten.
 *
 * @param json - Existing JSON file content.
 * @param theme - Claude Code theme name to set.
 * @returns Updated JSON string, or `Option.none()` if invalid.
 */
export const setClaudeTheme = (json: string, theme: string): Option.Option<string> =>
  Option.map(
    decodeJsonObject(json),
    (record) => `${JSON.stringify({ ...record, theme }, undefined, jsonIndent)}\n`,
  );

const updateFileIfPresent = Effect.fn("updateFileIfPresent")(function* (
  file: string,
  transform: (content: string) => Option.Option<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const current = yield* fs.readFileString(file).pipe(
    Effect.map(Option.some),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(Option.none<string>())),
  );
  if (Option.isNone(current)) {
    return;
  }
  yield* Option.match(transform(current.value), {
    onNone: () => Console.error(`catppuccin-flavor: skipping malformed config ${file}`),
    onSome: (next) =>
      next === current.value
        ? Effect.void
        : Atomic.replace(file, (temporary) => fs.writeFileString(temporary, next)),
  });
});

/**
 * Update the theme keys in `~/.codex/config.toml` and `~/.claude.json` when
 * those files exist, leaving all other runtime state intact.
 */
export const syncAgentConfigs = Effect.fn("syncAgentConfigs")(function* (
  home: string,
  appearance: Appearance,
) {
  const path = yield* Path.Path;
  const flavor = flavors[appearance];
  yield* updateFileIfPresent(path.join(home, ".codex", "config.toml"), (toml) =>
    setCodexTuiTheme(toml, flavor.codexTheme),
  );
  yield* updateFileIfPresent(path.join(home, ".claude.json"), (json) =>
    setClaudeTheme(json, flavor.claudeTheme),
  );
});

/**
 * Link <dir>/current to the flavor for `appearance`, replacing it in one
 * step so a reader never sees it missing.
 */
export const pointAt = Effect.fn("pointAt")(function* (dir: string, appearance: Appearance) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* Atomic.replace(path.join(dir, "current"), (temporary) =>
    fs.symlink(flavors[appearance].dir, temporary),
  );
});

const command = Command.make(
  "catppuccin-flavor",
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
      yield* syncAgentConfigs(home, appearance);
    }),
).pipe(Command.withDescription("Point every tool at the Catppuccin flavor for an appearance"));

Script.main(import.meta, command);
