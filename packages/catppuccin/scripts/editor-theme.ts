#!/usr/bin/env bun
/**
 * Install Catppuccin's theme plugin/extension in an editor if its CLI is
 * installed and the theme isn't already present. A missing CLI is a clean
 * no-op; an install failure propagates so bootstrap surfaces it.
 *
 * Usage: editor-theme.ts <datagrip|devin>
 */
import * as Script from "@universe/effect-bun/Script";
import * as Subprocess from "@universe/effect-bun/Subprocess";
import { Argument, Command } from "effect/cli";
import { Config, Effect, FileSystem, Path, Struct } from "effect";

const ownerExecute = 0o100;
const binary = 2;

const isExecutable = Effect.fn("isExecutable")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.stat(file).pipe(
    Effect.map(
      ({ mode, type }) => type === "File" && Math.trunc(mode / ownerExecute) % binary === 1,
    ),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(false)),
  );
});

const hasJetBrainsPlugin = Effect.fn("hasJetBrainsPlugin")(function* (
  home: string,
  pattern: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.join(home, "Library", "Application Support", "JetBrains");
  return yield* fs.glob(pattern, { root }).pipe(
    Effect.map((matches) => matches.length > 0),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(false)),
  );
});

const hasVsCodeExtension = Effect.fn("hasVsCodeExtension")(function* (
  cli: string,
  extensionId: string,
) {
  const output = yield* Subprocess.output([cli, "--list-extensions"]);
  const wanted = extensionId.toLowerCase();
  return output.split(/\r?\n/u).some((line) => line.trim().toLowerCase() === wanted);
});

const editors = {
  datagrip: {
    cliPath: ["Applications", "DataGrip.app", "Contents", "MacOS", "datagrip"],
    installed: (home: string) => hasJetBrainsPlugin(home, "DataGrip*/plugins/Catppuccin Theme"),
    installArgs: ["installPlugins", "com.github.catppuccin.jetbrains"],
  },
  devin: {
    cliPath: ["Applications", "Devin.app", "Contents", "Resources", "app", "bin", "devin-desktop"],
    installed: (_home: string, cli: string) => hasVsCodeExtension(cli, "catppuccin.catppuccin-vsc"),
    installArgs: ["--install-extension", "catppuccin.catppuccin-vsc"],
  },
} as const;

/** Supported editor targets. */
export type Target = keyof typeof editors;

/**
 * Install the Catppuccin theme for `target` under `home` if the editor's CLI
 * exists and the theme is not already installed.
 */
export const ensureEditorTheme = Effect.fn("ensureEditorTheme")(function* (
  target: Target,
  home: string,
) {
  const path = yield* Path.Path;
  const editor = editors[target];
  const cli = path.join(home, ...editor.cliPath);
  if (!(yield* isExecutable(cli))) {
    return;
  }
  if (yield* editor.installed(home, cli)) {
    return;
  }
  yield* Subprocess.run([cli, ...editor.installArgs]);
});

const command = Command.make(
  "editor-theme",
  {
    target: Argument.Literals("target", Struct.keys(editors)).pipe(
      Argument.withDescription("The editor to install the Catppuccin theme in"),
    ),
  },
  ({ target }) =>
    Effect.gen(function* () {
      const home = yield* Config.String("HOME");
      yield* ensureEditorTheme(target, home);
    }),
).pipe(Command.withDescription("Install the Catppuccin theme in an editor when present"));

Script.main(import.meta, command);
