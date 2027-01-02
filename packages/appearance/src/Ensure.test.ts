import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path } from "effect";
import { describe, expect } from "bun:test";
import { ensureAppearance } from "#Ensure";
import { pointAt } from "#Flavor";

const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dir = yield* Testing.temporaryDirectory;
  const configHome = yield* Testing.temporaryDirectory;
  yield* fs.makeDirectory(path.join(dir, "light"));
  yield* fs.makeDirectory(path.join(dir, "dark"));
  yield* Testing.writeFile(path.join(dir, "light", "starship.toml"), "light");
  yield* Testing.writeFile(path.join(dir, "dark", "starship.toml"), "dark");
  return { fs, path, dir, configHome };
});

describe("ensureAppearance", () => {
  Testing.effect("initializes current to dark and creates XDG bridges when unset", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { dir, configHome } = yield* setup;

      yield* ensureAppearance(dir, configHome);

      expect(yield* fs.readLink(path.join(dir, "current"))).toBe("dark");
      const bridge = path.join(configHome, "starship.toml");
      expect(yield* fs.readLink(bridge)).toBe(path.join(dir, "current", "starship.toml"));
      expect(yield* fs.readFileString(bridge)).toBe("dark");
    }),
  );

  Testing.effect("preserves an existing current link", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { dir, configHome } = yield* setup;
      yield* pointAt(dir, "light");

      yield* ensureAppearance(dir, configHome);

      expect(yield* fs.readLink(path.join(dir, "current"))).toBe("light");
      expect(yield* fs.readFileString(path.join(configHome, "starship.toml"))).toBe("light");
    }),
  );
});
