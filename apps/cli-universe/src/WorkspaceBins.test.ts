import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path } from "effect";
import { describe, expect } from "bun:test";
import { extractPackageBins, syncWorkspaceBins } from "#WorkspaceBins";

describe("WorkspaceBins", () => {
  Testing.effect("extracts string and record bin declarations", () =>
    Effect.gen(function* () {
      const fromString = yield* extractPackageBins("packages/foo", {
        name: "@universe/foo",
        bin: "./src/Bin.ts",
      });
      expect(fromString).toEqual([
        { workspaceDir: "packages/foo", name: "foo", target: "./src/Bin.ts" },
      ]);

      const fromRecord = yield* extractPackageBins("packages/bar", {
        name: "@universe/bar",
        bin: { "universe-bar": "./src/Bin.ts", "bar-aux": "./src/Aux.ts" },
      });
      expect(fromRecord).toEqual([
        { workspaceDir: "packages/bar", name: "universe-bar", target: "./src/Bin.ts" },
        { workspaceDir: "packages/bar", name: "bar-aux", target: "./src/Aux.ts" },
      ]);

      const empty = yield* extractPackageBins("packages/lib", { name: "@universe/lib" });
      expect(empty).toEqual([]);
    }),
  );

  Testing.effect("rejects bin names containing path separators", () =>
    Effect.gen(function* () {
      const err = yield* extractPackageBins("packages/bad", {
        name: "@universe/bad",
        bin: { "../escape": "./src/Bin.ts" },
      }).pipe(Effect.flip);
      expect(err._tag).toBe("InvalidBinNameError");
    }),
  );

  Testing.effect("links workspace bins and prunes stale symlinks", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* Testing.temporaryDirectory;

      yield* Testing.writeFile(
        path.join(root, "package.json"),
        JSON.stringify({
          name: "repo",
          workspaces: ["apps/cli-universe", "packages/alpha", "packages/lib"],
        }),
      );
      yield* Testing.writeFile(
        path.join(root, "apps/cli-universe/package.json"),
        JSON.stringify({ name: "@universe/cli", bin: { universe: "./src/Bin.ts" } }),
      );
      yield* Testing.writeFile(
        path.join(root, "apps/cli-universe/src/Bin.ts"),
        "#!/usr/bin/env bun\n",
      );
      yield* Testing.writeFile(
        path.join(root, "packages/alpha/package.json"),
        JSON.stringify({
          name: "@universe/alpha",
          bin: { "universe-alpha": "./src/Bin.ts" },
        }),
      );
      yield* Testing.writeFile(
        path.join(root, "packages/alpha/src/Bin.ts"),
        "#!/usr/bin/env bun\n",
      );
      yield* Testing.writeFile(
        path.join(root, "packages/lib/package.json"),
        JSON.stringify({ name: "@universe/lib" }),
      );

      // Seed a stale symlink that should be pruned.
      const staleDir = path.join(root, ".mise/bin/packages/obsolete");
      yield* fs.makeDirectory(staleDir, { recursive: true });
      yield* fs.symlink("../../../../packages/obsolete/src/Bin.ts", path.join(staleDir, "old"));

      const first = yield* syncWorkspaceBins(root);
      expect(first.linked.map((bin) => `${bin.workspaceDir}:${bin.name}`)).toEqual([
        "apps/cli-universe:universe",
        "packages/alpha:universe-alpha",
      ]);
      expect(first.removed).toEqual([path.join(staleDir, "old")]);
      expect(yield* fs.exists(staleDir)).toBe(false);

      const cliLink = path.join(root, ".mise/bin/apps/cli-universe/universe");
      const pkgLink = path.join(root, ".mise/bin/packages/alpha/universe-alpha");
      expect(yield* fs.readLink(cliLink)).toBe("../../../../apps/cli-universe/src/Bin.ts");
      expect(yield* fs.readLink(pkgLink)).toBe("../../../../packages/alpha/src/Bin.ts");
      expect(yield* fs.exists(path.join(root, ".mise/bin/packages/lib"))).toBe(false);

      // Re-running is idempotent.
      const second = yield* syncWorkspaceBins(root);
      expect(second.removed).toEqual([]);
    }),
  );

  Testing.effect("fails with MissingBinTargetError when a declared target does not exist", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const root = yield* Testing.temporaryDirectory;

      yield* Testing.writeFile(
        path.join(root, "package.json"),
        JSON.stringify({ name: "repo", workspaces: ["packages/missing"] }),
      );
      yield* Testing.writeFile(
        path.join(root, "packages/missing/package.json"),
        JSON.stringify({ name: "@universe/missing", bin: { ghost: "./src/Missing.ts" } }),
      );

      const err = yield* syncWorkspaceBins(root).pipe(
        Effect.match({
          onFailure: (failure) => failure._tag,
          onSuccess: () => "ok",
        }),
      );
      expect(err).toBe("MissingBinTargetError");
    }),
  );

  Testing.effect("expands wildcard workspace patterns and atomically updates changed targets", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* Testing.temporaryDirectory;

      yield* Testing.writeFile(
        path.join(root, "package.json"),
        JSON.stringify({ name: "repo", workspaces: ["apps/*", "packages/*"] }),
      );
      yield* Testing.writeFile(
        path.join(root, "packages/demo/package.json"),
        JSON.stringify({ name: "@universe/demo", bin: { demo: "./src/Bin.ts" } }),
      );
      yield* Testing.writeFile(path.join(root, "packages/demo/src/Bin.ts"), "#!/usr/bin/env bun\n");
      yield* Testing.writeFile(
        path.join(root, "packages/demo/src/NewBin.ts"),
        "#!/usr/bin/env bun\n",
      );

      const first = yield* syncWorkspaceBins(root);
      expect(first.linked.map((bin) => `${bin.workspaceDir}:${bin.name}`)).toEqual([
        "packages/demo:demo",
      ]);

      const linkPath = path.join(root, ".mise/bin/packages/demo/demo");
      expect(yield* fs.readLink(linkPath)).toBe("../../../../packages/demo/src/Bin.ts");

      yield* Testing.writeFile(
        path.join(root, "packages/demo/package.json"),
        JSON.stringify({ name: "@universe/demo", bin: { demo: "./src/NewBin.ts" } }),
      );
      yield* syncWorkspaceBins(root);
      expect(yield* fs.readLink(linkPath)).toBe("../../../../packages/demo/src/NewBin.ts");
    }),
  );

  Testing.effect("rejects unsafe workspace patterns before pruning existing bins", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = path.join(yield* Testing.temporaryDirectory, "repo");
      const stale = path.join(root, ".mise/bin/old");
      yield* Testing.writeFile(stale, "");
      yield* Effect.forEach(
        ["../outside", "packages/../../outside/*", "/absolute", "/*", String.raw`..\escape`, ""],
        (pattern) =>
          Effect.gen(function* () {
            yield* Testing.writeFile(
              path.join(root, "package.json"),
              JSON.stringify({ workspaces: [pattern] }),
            );
            const error = yield* syncWorkspaceBins(root).pipe(Effect.flip);
            expect(error._tag).toBe("SchemaError");
            expect(yield* fs.exists(stale)).toBe(true);
          }),
      );
    }),
  );
});
