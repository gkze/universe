import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path } from "effect";
import { ScriptedSpawner } from "effected/commands/ScriptedSpawner";
import { expect } from "bun:test";
import { writeNotices } from "#Notices";

const localPackage = {
  authors: [],
  license: "MIT",
  manifest_path: "Cargo.toml",
  name: "meerkat-runtime",
  // oxlint-disable-next-line unicorn/no-null -- Cargo encodes a local source as JSON null.
  source: null,
  version: "1.0.0",
};

Testing.effect("notices follow resolved pins and exclude workspace crates", () =>
  Effect.gen(function* () {
    const root = yield* Testing.temporaryDirectory;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dirs = [
      ".build/checkouts/Example",
      "node_modules/oxfmt",
      "node_modules/oxlint",
      "tsrs",
      "sample",
    ];
    yield* Effect.forEach(dirs, (dir) =>
      Effect.gen(function* () {
        yield* fs.makeDirectory(path.join(root, dir), { recursive: true });
        yield* fs.writeFileString(path.join(root, dir, "LICENSE.txt"), `terms for ${dir}`);
      }),
    );
    const pins = [{ location: "https://example.org/Example.git", state: { revision: "abc" } }];
    yield* fs.writeFileString(path.join(root, "Package.resolved"), JSON.stringify({ pins }));
    const dependency = {
      ...localPackage,
      manifest_path: path.join(root, "sample", "Cargo.toml"),
      name: "sample",
      source: "registry",
    };
    const spawner = ScriptedSpawner.make((command) => ({
      stdout: command === "cargo" ? JSON.stringify({ packages: [localPackage, dependency] }) : root,
    }));
    const dest = yield* writeNotices(root, path.join(root, "tsrs")).pipe(
      Effect.provide(spawner.layer),
    );
    const text = yield* fs.readFileString(dest);
    expect(text).toContain("Example.git @ abc");
    expect(text).toContain("sample 1.0.0 (MIT)");
    expect(text).not.toContain("meerkat-runtime");
    for (const dir of dirs) {
      expect(text).toContain(`terms for ${dir}`);
    }
  }),
);
