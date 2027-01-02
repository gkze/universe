import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Option, Path } from "effect";
import { describe, expect } from "bun:test";
import { syncXDGBridges } from "#Bridges";

const lstatOptional = Effect.fn("lstatOptional")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.lstat(file).pipe(
    Effect.map(Option.some),
    Effect.catchReason("PlatformError", "NotFound", () =>
      Effect.succeed(Option.none<FileSystem.File.Info>()),
    ),
  );
});

const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dir = yield* Testing.temporaryDirectory;
  const configHome = yield* Testing.temporaryDirectory;
  yield* fs.makeDirectory(path.join(dir, "light"));
  yield* Testing.writeFile(path.join(dir, "light", "starship.toml"), "light");
  yield* fs.symlink("light", path.join(dir, "current"));
  return { fs, path, dir, configHome };
});

describe("syncXDGBridges", () => {
  Testing.effect("creates missing links for present targets, including parent dirs", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { dir, configHome } = yield* setup;
      yield* fs.makeDirectory(path.join(dir, "light", "eza"));
      yield* Testing.writeFile(path.join(dir, "light", "eza", "theme.yml"), "eza");

      yield* syncXDGBridges(dir, configHome);

      const starship = path.join(configHome, "starship.toml");
      expect((yield* fs.lstat(starship)).type).toBe("SymbolicLink");
      expect(yield* fs.readLink(starship)).toBe(path.join(dir, "current", "starship.toml"));
      expect(yield* fs.readFileString(starship)).toBe("light");

      const eza = path.join(configHome, "eza", "theme.yml");
      expect(yield* fs.readLink(eza)).toBe(path.join(dir, "current", "eza", "theme.yml"));
      expect(yield* fs.readFileString(eza)).toBe("eza");
    }),
  );

  Testing.effect("refreshes an existing appearance-managed symlink", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { dir, configHome } = yield* setup;
      const starship = path.join(configHome, "starship.toml");
      yield* fs.symlink(path.join(dir, "light", "starship.toml"), starship);

      yield* syncXDGBridges(dir, configHome);

      expect(yield* fs.readLink(starship)).toBe(path.join(dir, "current", "starship.toml"));
      expect(yield* fs.readFileString(starship)).toBe("light");
    }),
  );

  Testing.effect("does not clobber a regular file or directory", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { dir, configHome } = yield* setup;
      const starship = path.join(configHome, "starship.toml");
      yield* Testing.writeFile(starship, "user config");
      const batDir = path.join(configHome, "bat", "config");
      yield* fs.makeDirectory(batDir, { recursive: true });

      yield* syncXDGBridges(dir, configHome);

      expect((yield* fs.lstat(starship)).type).toBe("File");
      expect(yield* fs.readFileString(starship)).toBe("user config");
      expect((yield* fs.lstat(batDir)).type).toBe("Directory");
    }),
  );

  Testing.effect("does not clobber foreign symlinks, dangling or live", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { dir, configHome } = yield* setup;
      const outside = yield* Testing.temporaryDirectory;
      const external = yield* Testing.writeFile(path.join(outside, "fzfrc"), "user fzf");
      const fzfrc = path.join(configHome, "fzf", "fzfrc");
      yield* fs.makeDirectory(path.join(configHome, "fzf"));
      yield* fs.symlink(external, fzfrc);
      yield* Testing.writeFile(path.join(dir, "light", "fzfrc"), "light");
      const dangling = path.join(outside, "missing");
      const pgcli = path.join(configHome, "pgcli", "config");
      yield* fs.makeDirectory(path.join(configHome, "pgcli"));
      yield* fs.symlink(dangling, pgcli);

      yield* syncXDGBridges(dir, configHome);

      expect(yield* fs.readLink(fzfrc)).toBe(external);
      expect(yield* fs.readFileString(external)).toBe("user fzf");
      expect(yield* fs.readLink(pgcli)).toBe(dangling);
    }),
  );

  Testing.effect("prunes a managed symlink whose target is gone", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { dir, configHome } = yield* setup;
      const starship = path.join(configHome, "starship.toml");
      yield* fs.remove(path.join(dir, "light", "starship.toml"));
      yield* fs.symlink(path.join(dir, "current", "starship.toml"), starship);

      yield* syncXDGBridges(dir, configHome);

      expect(Option.isNone(yield* lstatOptional(starship))).toBe(true);
    }),
  );
});
