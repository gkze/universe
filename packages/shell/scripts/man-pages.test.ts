import * as Testing from "@universe/effect-bun/Testing";
import { Effect, FileSystem, Path, Result } from "effect";
import { describe, expect } from "bun:test";
import { inputsFile } from "#mise";
import { write } from "#man-pages";

describe("write", () => {
  Testing.effect(
    "migrates an existing directory to a symlink pointing to a versioned sibling directory",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* Testing.temporaryDirectory;
        const out = path.join(dir, "man");
        const target = yield* Testing.writeFile(path.join(dir, "install/rg.1"), "rg page");
        yield* Testing.writeFile(path.join(out, "man1/old.1"), "");

        yield* write({
          pages: new Map([["man1/rg.1", { target }]]),
          inputs: ["/some/mise.lock"],
          outDir: out,
        });

        expect((yield* fs.lstat(out)).type).toBe("SymbolicLink");
        const versioned = yield* fs.readLink(out);
        expect((yield* fs.readDirectory(out)).toSorted()).toEqual([inputsFile, "man1"]);
        expect(yield* fs.readDirectory(path.join(out, "man1"))).toEqual(["rg.1"]);
        expect(yield* fs.readLink(path.join(out, "man1/rg.1"))).toBe(target);
        expect(yield* fs.readFileString(path.join(out, inputsFile))).toBe("/some/mise.lock\n");
        expect((yield* fs.readDirectory(dir)).toSorted()).toEqual(["install", "man", versioned]);
      }),
  );

  Testing.effect("atomically replaces an existing symlink and removes the previous version", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const out = path.join(dir, "man");
      const first = yield* Testing.writeFile(path.join(dir, "install/rg.1"), "rg page");
      const second = yield* Testing.writeFile(path.join(dir, "install/fd.1"), "fd page");

      yield* write({
        pages: new Map([["man1/rg.1", { target: first }]]),
        inputs: ["/first/mise.lock"],
        outDir: out,
      });
      const firstVersion = yield* fs.readLink(out);

      yield* write({
        pages: new Map([["man1/fd.1", { target: second }]]),
        inputs: ["/second/mise.lock"],
        outDir: out,
      });
      const secondVersion = yield* fs.readLink(out);

      expect(secondVersion).not.toBe(firstVersion);
      expect(yield* fs.exists(path.join(dir, firstVersion))).toBe(false);
      expect(yield* fs.readDirectory(path.join(out, "man1"))).toEqual(["fd.1"]);
      expect(yield* fs.readFileString(path.join(out, inputsFile))).toBe("/second/mise.lock\n");
      expect((yield* fs.readDirectory(dir)).toSorted()).toEqual(["install", "man", secondVersion]);
    }),
  );

  Testing.effect("omits .inputs when inputs are withheld due to generation failures", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const out = path.join(dir, "man");
      const target = yield* Testing.writeFile(path.join(dir, "install/rg.1"), "rg page");

      yield* write({
        pages: new Map([["man1/rg.1", { target }]]),
        outDir: out,
      });

      expect(yield* fs.exists(path.join(out, inputsFile))).toBe(false);
      expect(yield* fs.readDirectory(out)).toEqual(["man1"]);
    }),
  );

  Testing.effect("cleans up the staging directory when creating outDir fails", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const blocker = yield* Testing.writeFile(path.join(dir, "not-a-dir"), "file");
      const out = path.join(blocker, "man");

      const outcome = yield* Effect.result(
        write({
          pages: new Map(),
          inputs: [],
          outDir: out,
        }),
      );

      expect(Result.isFailure(outcome)).toBe(true);
      expect(yield* fs.readDirectory(dir)).toEqual(["not-a-dir"]);
    }),
  );
});
