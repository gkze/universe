import * as Testing from "@universe/effect-bun/Testing";
import { Effect, FileSystem, Option, Path, Schema } from "effect";
import { describe, expect, test } from "bun:test";
import {
  loadCodexConfigSchema,
  pointAt,
  setClaudeTheme,
  setCodexTuiTheme,
  syncAgentConfigs,
} from "#catppuccin-flavor";

const parseJsonObject = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

/**
 * A fresh directory holding both flavors' directories, each with a file
 * naming its flavor, plus the link's path and the file system.
 */
const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dir = yield* Testing.temporaryDirectory;
  yield* Effect.forEach(
    ["latte", "frappe"],
    Effect.fnUntraced(function* (flavor) {
      yield* fs.makeDirectory(path.join(dir, flavor));
      yield* fs.writeFileString(path.join(dir, flavor, "fzfrc"), flavor);
    }),
  );
  return { fs, path, dir, link: path.join(dir, "current") };
});

describe("pointAt", () => {
  Testing.effect("links current to Latte in light mode", () =>
    Effect.gen(function* () {
      const { fs, dir, link } = yield* setup;
      yield* pointAt(dir, "light");
      expect(yield* fs.readLink(link)).toBe("latte");
    }),
  );

  Testing.effect("links current to Frappé in dark mode", () =>
    Effect.gen(function* () {
      const { fs, dir, link } = yield* setup;
      yield* pointAt(dir, "dark");
      expect(yield* fs.readLink(link)).toBe("frappe");
    }),
  );

  Testing.effect("replaces an existing link, not the directory it names", () =>
    Effect.gen(function* () {
      const { fs, path, dir, link } = yield* setup;
      yield* pointAt(dir, "light");
      yield* pointAt(dir, "dark");
      expect(yield* fs.readLink(link)).toBe("frappe");
      expect(yield* fs.readFileString(path.join(link, "fzfrc"))).toBe("frappe");
      expect((yield* fs.readDirectory(dir)).toSorted()).toEqual(["current", "frappe", "latte"]);
      expect(yield* fs.readDirectory(path.join(dir, "latte"))).toEqual(["fzfrc"]);
    }),
  );
});

describe("setCodexTuiTheme", () => {
  test("inserts theme under existing [tui] without disturbing other tables", () => {
    const input = '[tui]\nscreen_reader_detection_done = true\n\n[desktop]\nfoo = "bar"\n';
    expect(setCodexTuiTheme(input, "catppuccin-frappe")).toEqual(
      Option.some(
        '[tui]\ntheme = "catppuccin-frappe"\nscreen_reader_detection_done = true\n\n[desktop]\nfoo = "bar"\n',
      ),
    );
  });

  test("replaces existing theme key inside [tui]", () => {
    const input = '[tui]\ntheme = "catppuccin-latte"\nscreen_reader_detection_done = true\n';
    expect(setCodexTuiTheme(input, "catppuccin-frappe")).toEqual(
      Option.some('[tui]\ntheme = "catppuccin-frappe"\nscreen_reader_detection_done = true\n'),
    );
  });

  test("appends [tui] table when absent", () => {
    expect(setCodexTuiTheme('model = "gpt-5"\n', "catppuccin-latte")).toEqual(
      Option.some('model = "gpt-5"\n\n[tui]\ntheme = "catppuccin-latte"\n'),
    );
  });

  test("returns none for malformed TOML", () => {
    expect(Option.isNone(setCodexTuiTheme("[tui\nnot = valid", "catppuccin-latte"))).toBe(true);
  });

  test("returns none when [tui] appears inside a multiline string", () => {
    const input = 'note = """\n[tui]\nfoo = "bar"\n"""\n';
    expect(Option.isNone(setCodexTuiTheme(input, "catppuccin-frappe"))).toBe(true);
  });

  Testing.effect("validates against the official Codex config.schema.json", () =>
    Effect.gen(function* () {
      const schema = yield* loadCodexConfigSchema;
      expect(
        setCodexTuiTheme(
          '[tui]\nscreen_reader_detection_done = true\n\n[desktop]\nfoo = "bar"\n',
          "catppuccin-frappe",
          schema,
        ),
      ).toEqual(
        Option.some(
          '[tui]\ntheme = "catppuccin-frappe"\nscreen_reader_detection_done = true\n\n[desktop]\nfoo = "bar"\n',
        ),
      );
      expect(
        Option.isNone(setCodexTuiTheme("[tui]\ntheme = 123\n", "catppuccin-frappe", schema)),
      ).toBe(true);
      expect(
        Option.isNone(setCodexTuiTheme('tui = "not-a-table"\n', "catppuccin-frappe", schema)),
      ).toBe(true);
    }),
  );
});

describe("setClaudeTheme", () => {
  test("sets theme while preserving other keys", () => {
    const out = setClaudeTheme('{"numStartups": 5, "theme": "dark"}\n', "light-ansi");
    expect(Option.flatMap(out, parseJsonObject)).toEqual(
      Option.some({ numStartups: 5, theme: "light-ansi" }),
    );
  });

  test("returns none for malformed JSON", () => {
    expect(Option.isNone(setClaudeTheme("{not json", "dark-ansi"))).toBe(true);
  });
});

describe("syncAgentConfigs", () => {
  Testing.effect("updates existing Codex and Claude files and skips missing ones", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* Testing.temporaryDirectory;
      yield* fs.makeDirectory(path.join(home, ".codex"));
      const codexFile = path.join(home, ".codex", "config.toml");
      const claudeFile = path.join(home, ".claude.json");
      yield* fs.writeFileString(codexFile, "[tui]\nscreen_reader_detection_done = true\n");
      yield* fs.writeFileString(claudeFile, '{"numStartups": 1}\n');
      yield* fs.chmod(claudeFile, 0o600);

      yield* syncAgentConfigs(home, "dark");
      expect(yield* fs.readFileString(codexFile)).toContain('theme = "catppuccin-frappe"');
      expect(parseJsonObject(yield* fs.readFileString(claudeFile))).toEqual(
        Option.some({
          numStartups: 1,
          theme: "dark-ansi",
        }),
      );
      expect((yield* fs.lstat(claudeFile)).mode % 0o1_0000).toBe(0o600);

      yield* syncAgentConfigs(home, "light");
      expect(yield* fs.readFileString(codexFile)).toContain('theme = "catppuccin-latte"');
      expect(parseJsonObject(yield* fs.readFileString(claudeFile))).toEqual(
        Option.some({
          numStartups: 1,
          theme: "light-ansi",
        }),
      );
      expect((yield* fs.lstat(claudeFile)).mode % 0o1_0000).toBe(0o600);
    }),
  );

  Testing.effect("skips missing Codex and Claude config files without creating them", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = yield* Testing.temporaryDirectory;

      yield* syncAgentConfigs(home, "dark");

      expect(yield* fs.readDirectory(home)).toEqual([]);
    }),
  );

  Testing.effect("preserves malformed Codex and Claude config files on disk", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* Testing.temporaryDirectory;
      const codexFile = path.join(home, ".codex", "config.toml");
      const claudeFile = path.join(home, ".claude.json");
      const badToml = "[tui\nnot = valid\n";
      const badJson = "{not json\n";
      yield* Testing.writeFile(codexFile, badToml);
      yield* Testing.writeFile(claudeFile, badJson);

      yield* syncAgentConfigs(home, "dark");

      expect(yield* fs.readFileString(codexFile)).toBe(badToml);
      expect(yield* fs.readFileString(claudeFile)).toBe(badJson);
    }),
  );
});
