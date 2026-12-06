import * as Atomic from "#Atomic";
import * as Testing from "#Testing";
import { Effect, FileSystem, Path, Result } from "effect";
import { describe, expect } from "bun:test";

const permissionBits = 0o1_0000;
const ownerOnly = 0o600;
const fileMode = 0o644;
const dirMode = 0o755;

describe("Atomic.replace", () => {
  Testing.effect("preserves an existing regular file's permissions", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const file = path.join(dir, "secret.json");
      yield* fs.writeFileString(file, '{"a":1}\n');
      yield* fs.chmod(file, ownerOnly);

      yield* Atomic.replace(file, (temporary) => fs.writeFileString(temporary, '{"a":2}\n'));

      const info = yield* fs.lstat(file);
      expect(info.mode % permissionBits).toBe(ownerOnly);
      expect(yield* fs.readFileString(file)).toBe('{"a":2}\n');
    }),
  );

  Testing.effect("replaces symlinks without altering target directory permissions", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const first = path.join(dir, "first");
      const second = path.join(dir, "second");
      const link = path.join(dir, "current");
      yield* fs.makeDirectory(first);
      yield* fs.makeDirectory(second);
      yield* fs.chmod(first, dirMode);
      yield* fs.chmod(second, dirMode);

      yield* Atomic.replace(link, (temporary) => fs.symlink("first", temporary));
      yield* Atomic.replace(link, (temporary) => fs.symlink("second", temporary));

      expect(yield* fs.readLink(link)).toBe("second");
      expect((yield* fs.lstat(first)).mode % permissionBits).toBe(dirMode);
      expect((yield* fs.lstat(second)).mode % permissionBits).toBe(dirMode);
    }),
  );

  Testing.effect(
    "replaces a regular file with a symlink without altering target directory mode",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* Testing.temporaryDirectory;
        const targetDir = path.join(dir, "target-dir");
        const file = path.join(dir, "entry");
        yield* fs.makeDirectory(targetDir);
        yield* fs.chmod(targetDir, dirMode);
        yield* fs.writeFileString(file, "regular file");
        yield* fs.chmod(file, fileMode);

        yield* Atomic.replace(file, (temporary) => fs.symlink(targetDir, temporary));

        expect(yield* fs.readLink(file)).toBe(targetDir);
        expect((yield* fs.lstat(targetDir)).mode % permissionBits).toBe(dirMode);
      }),
  );

  Testing.effect("replaces a regular file with a dangling symlink", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const file = path.join(dir, "entry");
      yield* fs.writeFileString(file, "regular file");
      yield* fs.chmod(file, fileMode);

      yield* Atomic.replace(file, (temporary) => fs.symlink("missing-target", temporary));

      expect(yield* fs.readLink(file)).toBe("missing-target");
    }),
  );

  Testing.effect("removes the temporary file when creation fails", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const file = path.join(dir, "target.txt");
      yield* fs.writeFileString(file, "original");

      const outcome = yield* Effect.result(
        Atomic.replace(file, (temporary) =>
          fs.writeFileString(temporary, "partial").pipe(Effect.andThen(Effect.fail("boom"))),
        ),
      );

      expect(outcome).toEqual(Result.fail("boom"));
      expect(yield* fs.readFileString(file)).toBe("original");
      expect(yield* fs.readDirectory(dir)).toEqual(["target.txt"]);
    }),
  );

  Testing.effect("removes the temporary file when rename fails", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const targetDir = path.join(dir, "existing-dir");
      yield* fs.makeDirectory(targetDir);
      yield* fs.writeFileString(path.join(targetDir, "keep.txt"), "kept");

      const outcome = yield* Effect.result(
        Atomic.replace(targetDir, (temporary) => fs.writeFileString(temporary, "replacement")),
      );

      expect(Result.isFailure(outcome)).toBe(true);
      expect(yield* fs.readDirectory(dir)).toEqual(["existing-dir"]);
      expect(yield* fs.readFileString(path.join(targetDir, "keep.txt"))).toBe("kept");
    }),
  );
});
