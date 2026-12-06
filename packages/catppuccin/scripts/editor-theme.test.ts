import * as Testing from "@universe/effect-bun/Testing";
import { Effect, FileSystem, Path, Result } from "effect";
import { describe, expect, test } from "bun:test";
import { ensureEditorTheme, hasVsCodeExtensionLine } from "#editor-theme";
import type { Target } from "#editor-theme";

const executableMode = 0o755;

const cliSegments: Readonly<Record<Target, readonly string[]>> = {
  datagrip: ["Applications", "DataGrip.app", "Contents", "MacOS", "datagrip"],
  devin: ["Applications", "Devin.app", "Contents", "Resources", "app", "bin", "devin-desktop"],
};

const createFakeCli = Effect.fn("createFakeCli")(function* (home: string, target: Target) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const cli = path.join(home, ...cliSegments[target]);
  yield* Testing.writeFile(cli, "");
  yield* fs.chmod(cli, executableMode);
  return cli;
});

describe("hasVsCodeExtensionLine", () => {
  test("matches extension ids case-insensitively across CRLF and LF lines", () => {
    expect(
      hasVsCodeExtensionLine(
        "other.ext\r\n  Catppuccin.catppuccin-vsc  \n",
        "catppuccin.catppuccin-vsc",
      ),
    ).toBe(true);
  });

  test("returns false when the extension id is absent", () => {
    expect(hasVsCodeExtensionLine("other.ext\nanother.ext\n", "catppuccin.catppuccin-vsc")).toBe(
      false,
    );
  });
});

describe("ensureEditorTheme", () => {
  Testing.effect("is a no-op when the editor CLI is missing", () =>
    Effect.gen(function* () {
      const home = yield* Testing.temporaryDirectory;
      const spawner = yield* Testing.fakeSpawner(() => ({}));
      yield* ensureEditorTheme("datagrip", home).pipe(Effect.provide(spawner.layer));
      yield* ensureEditorTheme("devin", home).pipe(Effect.provide(spawner.layer));
      expect(yield* spawner.calls).toEqual([]);
    }),
  );

  Testing.effect("skips DataGrip install when the Catppuccin plugin directory exists", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* Testing.temporaryDirectory;
      yield* createFakeCli(home, "datagrip");
      yield* fs.makeDirectory(
        path.join(
          home,
          "Library",
          "Application Support",
          "JetBrains",
          "DataGrip2025.1",
          "plugins",
          "Catppuccin Theme",
        ),
        { recursive: true },
      );

      const spawner = yield* Testing.fakeSpawner(() => ({}));
      yield* ensureEditorTheme("datagrip", home).pipe(Effect.provide(spawner.layer));

      expect(yield* spawner.calls).toEqual([]);
    }),
  );

  Testing.effect("installs DataGrip plugin when absent and fails loudly on CLI error", () =>
    Effect.gen(function* () {
      const home = yield* Testing.temporaryDirectory;
      const cli = yield* createFakeCli(home, "datagrip");

      const okSpawner = yield* Testing.fakeSpawner(() => ({}));
      yield* ensureEditorTheme("datagrip", home).pipe(Effect.provide(okSpawner.layer));
      expect((yield* okSpawner.calls).map((call) => call.argv)).toEqual([
        [cli, "installPlugins", "com.github.catppuccin.jetbrains"],
      ]);

      const failingSpawner = yield* Testing.fakeSpawner(() => ({ exitCode: 1 }));
      const failed = yield* Effect.result(
        ensureEditorTheme("datagrip", home).pipe(Effect.provide(failingSpawner.layer)),
      );
      expect(Result.isFailure(failed)).toBe(true);
    }),
  );

  Testing.effect("skips Devin install when the extension is already listed", () =>
    Effect.gen(function* () {
      const home = yield* Testing.temporaryDirectory;
      const cli = yield* createFakeCli(home, "devin");

      const spawner = yield* Testing.fakeSpawner(({ argv }) =>
        argv[1] === "--list-extensions" ? { stdout: "Catppuccin.catppuccin-vsc\n" } : {},
      );
      yield* ensureEditorTheme("devin", home).pipe(Effect.provide(spawner.layer));

      expect((yield* spawner.calls).map((call) => call.argv)).toEqual([[cli, "--list-extensions"]]);
    }),
  );

  Testing.effect("installs Devin extension when absent and fails loudly on CLI error", () =>
    Effect.gen(function* () {
      const home = yield* Testing.temporaryDirectory;
      const cli = yield* createFakeCli(home, "devin");

      const okSpawner = yield* Testing.fakeSpawner(({ argv }) =>
        argv[1] === "--list-extensions" ? { stdout: "other.ext\n" } : {},
      );
      yield* ensureEditorTheme("devin", home).pipe(Effect.provide(okSpawner.layer));
      expect((yield* okSpawner.calls).map((call) => call.argv)).toEqual([
        [cli, "--list-extensions"],
        [cli, "--install-extension", "catppuccin.catppuccin-vsc"],
      ]);

      const failingSpawner = yield* Testing.fakeSpawner(({ argv }) =>
        argv[1] === "--list-extensions" ? { stdout: "" } : { exitCode: 1 },
      );
      const failed = yield* Effect.result(
        ensureEditorTheme("devin", home).pipe(Effect.provide(failingSpawner.layer)),
      );
      expect(Result.isFailure(failed)).toBe(true);
    }),
  );
});
