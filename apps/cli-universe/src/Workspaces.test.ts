import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path } from "effect";
import { describe, expect } from "bun:test";
import { DeclaredWorkspaces } from "effected/workspaces/DeclaredWorkspaces";

describe("DeclaredWorkspaces.directories", () => {
  Testing.effect(
    "keeps declaration order and expands sorted packages once without following links",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* Testing.temporaryDirectory;
        const workspaces = [
          "packages/z",
          "missing/*",
          "packages/*",
          "apps/cli",
          "apps/user-*/executor-app",
          "empty",
          "missing",
          "alias/*",
          "alias/a",
          "linked",
        ];
        yield* Testing.writeFile(path.join(root, "package.json"), JSON.stringify({ workspaces }));
        yield* Effect.forEach(["packages/z", "packages/b", "packages/a", "apps/cli"], (dir) =>
          Testing.writeFile(path.join(root, dir, "package.json"), "{}"),
        );
        yield* Testing.writeFile(path.join(root, "packages/other/README.md"), "");
        yield* Testing.writeFile(path.join(root, "packages/file"), "");
        yield* fs.makeDirectory(path.join(root, "empty"));
        yield* fs.makeDirectory(path.join(root, "linked"));
        yield* fs.symlink("../apps/cli/package.json", path.join(root, "linked/package.json"));
        yield* Testing.writeFile(path.join(root, "apps/user-z/executor-app/package.json"), "{}");
        yield* Testing.writeFile(path.join(root, "apps/device-z/executor-app/package.json"), "{}");
        yield* fs.symlink("user-z", path.join(root, "apps/user-a"));
        yield* fs.symlink("packages", path.join(root, "alias"));
        yield* fs.symlink("a", path.join(root, "packages/link"));
        expect(yield* DeclaredWorkspaces.directories(root)).toEqual([
          "packages/z",
          "packages/a",
          "packages/b",
          "apps/cli",
          "apps/user-z/executor-app",
        ]);
      }),
  );
});
