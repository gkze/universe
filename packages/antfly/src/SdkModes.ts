import { Effect, FileSystem } from "effect";
import { digest } from "@universe/openapi-blood/Native";
import { requireSdk } from "#SdkInputs";

const modeRange = 0o1_0000;
const octal = 8;
const width = 4;

export const inspect = Effect.fn("antfly.inspect")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const files = (yield* fs.readDirectory(root, { recursive: true })).toSorted();
  return yield* Effect.forEach(files, (path) =>
    Effect.gen(function* () {
      const file = `${root}/${path}`;
      const stat = yield* fs.lstat(file);
      yield* requireSdk(
        stat.type === "File" || stat.type === "Directory",
        `Unexpected SDK member: ${path}`,
      );
      const directory = stat.type === "Directory";
      const mode = (stat.mode % modeRange).toString(octal).padStart(width, "0");
      return {
        path,
        mode,
        kind: directory ? "directory" : "file",
        digest: digest(directory ? "" : yield* fs.readFile(file)),
      };
    }),
  );
});
type Entry = Effect.Success<ReturnType<typeof inspect>>[number];
export const contentsId = (entries: readonly Entry[]): string => digest(JSON.stringify(entries));

const file = 0o644;
const executableMode = 0o755;
const immutable = 0o444;
const immutableExecutable = 0o555;

const permissions = (entry: Entry, mounted: boolean) => {
  const executable = entry.kind === "directory" || entry.mode === "0555" || entry.mode === "0755";
  if (mounted && entry.kind === "file" && entry.path.startsWith(".blood/pkgs/")) {
    return executable ? immutableExecutable : immutable;
  }
  return executable ? executableMode : file;
};
export const mountModes = Effect.fn("antfly.mountModes")(function* (
  root: string,
  mounted: boolean,
) {
  const fs = yield* FileSystem.FileSystem;
  const entries = yield* inspect(root);
  for (const entry of entries) {
    const mode = permissions(entry, mounted);
    if (Number.parseInt(entry.mode, 8) !== mode) {
      yield* fs.chmod(`${root}/${entry.path}`, mode);
    }
  }
});
