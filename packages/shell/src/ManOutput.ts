import { Console, Effect, FileSystem, Option, Path } from "effect";
import { entry, refuse } from "#CacheOutput";
import { StagedFile } from "effected/files/StagedFile";
import type { UnsafeOutput } from "#CacheOutput";
import { inputsFile } from "#Mise";
import { pageName } from "#ManPageRules";
// Effect FileSystem.remove cannot require an empty directory on the Bun backend.
// oxlint-disable-next-line import/no-nodejs-modules
import { rmdir } from "node:fs";

// Reject mixed trees before moving the output or retiring a previous version.
// Effect's recursive remove can erase unexpected children. rmdir only accepts empty directories.
const removeEmpty = (dir: string) =>
  Effect.callback<string, UnsafeOutput>((resume) => {
    rmdir(dir, (error) => {
      resume(error === null ? Effect.succeed(dir) : Effect.fail(refuse(dir)));
    });
  });

const checkTree = Effect.fn("checkTree")(function* (dir: string, clean?: boolean) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if ((yield* fs.lstat(dir)).type !== "Directory") {
    yield* refuse(dir);
  }
  yield* Effect.forEach(
    yield* fs.readDirectory(dir),
    (name) =>
      Effect.gen(function* () {
        const section = path.join(dir, name);
        const { type } = yield* fs.lstat(section);
        if (name === inputsFile && type === "File") {
          yield* clean === true ? fs.remove(section) : Effect.void;
          return;
        }
        if (!/^man[1-9n]$/u.test(name) || type !== "Directory") {
          yield* refuse(section);
        }
        yield* Effect.forEach(
          yield* fs.readDirectory(section),
          (file) =>
            Effect.gen(function* () {
              const link = path.join(section, file);
              if (
                Option.isNone(pageName(path.join(name, file))) ||
                (yield* fs.lstat(link)).type !== "SymbolicLink"
              ) {
                yield* refuse(link);
              }
              if (clean === true) {
                yield* fs.remove(link);
              }
            }),
          { discard: true },
        );
        if (clean === true) {
          yield* removeEmpty(section);
        }
      }),
    { discard: true },
  );
  if (clean === true) {
    yield* removeEmpty(dir);
  }
});

export const removeStaging = Effect.fn("removeStaging")(function* (dir: string) {
  yield* checkTree(dir, true).pipe(
    Effect.catch((error) => Console.error(`man-pages: failed to remove ${dir}: ${error.message}`)),
  );
});

const versionPath = Effect.fn("versionPath")(function* (outDir: string) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const target = yield* fs.readLink(outDir);
  const prefix = path.basename(outDir);
  if (
    !target.startsWith(prefix) ||
    !/^\.-?[a-f0-9]+\.-?[a-f0-9]+$/u.test(target.slice(prefix.length))
  ) {
    return yield* refuse(outDir);
  }
  return path.join(path.dirname(outDir), target);
});

export const previousVersion = Effect.fn("previousVersion")(function* (
  outDir: string,
  fresh: string,
  existing: Option.Option<FileSystem.File.Info>,
) {
  if (Option.isNone(existing)) {
    return Option.none<string>();
  }
  if (existing.value.type !== "SymbolicLink") {
    return yield* refuse(outDir);
  }
  const dir = yield* versionPath(outDir);
  if (dir === fresh || Option.isNone(yield* entry(dir))) {
    return Option.none<string>();
  }
  yield* checkTree(dir);
  return Option.some(dir);
});

export const publish = Effect.fn("publish")(function* (outDir: string, fresh: string) {
  const path = yield* Path.Path;
  yield* StagedFile.symlink(outDir, path.basename(fresh));
});
