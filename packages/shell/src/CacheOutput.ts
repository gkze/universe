import { Effect, FileSystem, Option, Path, Schema } from "effect";

/** A destination contains entries the generator cannot safely manage. */
export class UnsafeOutput extends Schema.TaggedError<UnsafeOutput>()("UnsafeOutput", {
  message: Schema.String,
}) {}

export const refuse = (file: string): UnsafeOutput =>
  new UnsafeOutput({ message: `Unsafe cache output: ${file}` });

export const entry = Effect.fn("entry")(function* (file: string) {
  return yield* FileSystem.FileSystem.use((fs) => fs.lstat(file)).pipe(
    Effect.map(Option.some),
    Effect.catchReason("PlatformError", "NotFound", () =>
      Effect.succeed(Option.none<FileSystem.File.Info>()),
    ),
  );
});

const parentsOf = (absolute: string, root: string, path: Path.Path) =>
  absolute
    .slice(root.length)
    .split(path.sep)
    .map((_part, index, parts) => path.join(root, ...parts.slice(0, index + 1)));

/** Check each ancestor before creating or inspecting its child. */
export const ensureDirectory = Effect.fn("ensureDirectory")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const absolute = path.resolve(directory);
  const { root } = path.parse(absolute);
  yield* Effect.forEach(
    parentsOf(absolute, root, path),
    (part) =>
      Effect.gen(function* () {
        const existing = yield* entry(part);
        if (Option.isNone(existing)) {
          yield* fs.makeDirectory(part);
        } else if (existing.value.type !== "Directory") {
          yield* refuse(part);
        }
      }),
    { discard: true },
  );
});
