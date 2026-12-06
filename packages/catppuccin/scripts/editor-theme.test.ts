import * as Testing from "@universe/effect-bun/Testing";
import { Effect, FileSystem, Path, Result } from "effect";
import { describe, expect } from "bun:test";
import { ensureEditorTheme } from "#editor-theme";

const executableMode = 0o755;

const writeFakeCli = Effect.fn("writeFakeCli")(function* (file: string, script: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* Testing.writeFile(file, script);
  yield* fs.chmod(file, executableMode);
});

describe("ensureEditorTheme", () => {
  Testing.effect("is a no-op when the editor CLI is missing", () =>
    Effect.gen(function* () {
      const home = yield* Testing.temporaryDirectory;
      yield* ensureEditorTheme("datagrip", home);
      yield* ensureEditorTheme("devin", home);
    }),
  );

  Testing.effect("skips DataGrip install when the Catppuccin plugin directory exists", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* Testing.temporaryDirectory;
      const cli = path.join(home, "Applications", "DataGrip.app", "Contents", "MacOS", "datagrip");
      const marker = path.join(home, "ran");
      yield* writeFakeCli(cli, `#!/bin/sh\necho "$@" > "${marker}"\n`);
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

      yield* ensureEditorTheme("datagrip", home);

      expect(yield* fs.exists(marker)).toBe(false);
    }),
  );

  Testing.effect("installs DataGrip plugin when absent and fails loudly on CLI error", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* Testing.temporaryDirectory;
      const cli = path.join(home, "Applications", "DataGrip.app", "Contents", "MacOS", "datagrip");
      const log = path.join(home, "args.txt");
      yield* writeFakeCli(cli, `#!/bin/sh\necho "$@" > "${log}"\n`);

      yield* ensureEditorTheme("datagrip", home);
      expect((yield* fs.readFileString(log)).trim()).toBe(
        "installPlugins com.github.catppuccin.jetbrains",
      );

      yield* writeFakeCli(cli, "#!/bin/sh\nexit 1\n");
      const failed = yield* Effect.result(ensureEditorTheme("datagrip", home));
      expect(Result.isFailure(failed)).toBe(true);
    }),
  );

  Testing.effect("skips Devin install when the extension is already listed", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* Testing.temporaryDirectory;
      const cli = path.join(
        home,
        "Applications",
        "Devin.app",
        "Contents",
        "Resources",
        "app",
        "bin",
        "devin-desktop",
      );
      const marker = path.join(home, "installed");
      yield* writeFakeCli(
        cli,
        `#!/bin/sh\nif [ "$1" = "--list-extensions" ]; then\n  echo "Catppuccin.catppuccin-vsc"\n  exit 0\nfi\necho "$@" > "${marker}"\n`,
      );

      yield* ensureEditorTheme("devin", home);

      expect(yield* fs.exists(marker)).toBe(false);
    }),
  );

  Testing.effect("installs Devin extension when absent and fails loudly on CLI error", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* Testing.temporaryDirectory;
      const cli = path.join(
        home,
        "Applications",
        "Devin.app",
        "Contents",
        "Resources",
        "app",
        "bin",
        "devin-desktop",
      );
      const log = path.join(home, "args.txt");
      yield* writeFakeCli(
        cli,
        `#!/bin/sh\nif [ "$1" = "--list-extensions" ]; then\n  echo "other.ext"\n  exit 0\nfi\necho "$@" > "${log}"\n`,
      );

      yield* ensureEditorTheme("devin", home);
      expect((yield* fs.readFileString(log)).trim()).toBe(
        "--install-extension catppuccin.catppuccin-vsc",
      );

      yield* writeFakeCli(
        cli,
        '#!/bin/sh\nif [ "$1" = "--list-extensions" ]; then\n  exit 0\nfi\nexit 1\n',
      );
      const failed = yield* Effect.result(ensureEditorTheme("devin", home));
      expect(Result.isFailure(failed)).toBe(true);
    }),
  );
});
