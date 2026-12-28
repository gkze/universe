import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path } from "effect";
import { describe, expect } from "bun:test";
import { DeclaredWorkspaces } from "effected/workspaces/DeclaredWorkspaces";
import { command } from "#index";

describe("universe cli compositor", () => {
  Testing.effect("mounts workspace package CLIs under universe", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = path.resolve(import.meta.dir, "../../..");
      const directories = yield* DeclaredWorkspaces.directories(root);
      const owners = yield* Effect.filter(directories, (dir) =>
        fs.exists(path.join(root, dir, "src/Cli.ts")),
      );
      expect(command.name).toBe("universe");
      const mounted = command.subcommands.flatMap((group) =>
        group.commands.map((subcommand) => subcommand.name),
      );
      expect(mounted.toSorted()).toEqual(
        [...owners.map((dir) => path.basename(dir)), "sync-bins"].toSorted(),
      );
    }),
  );
});
