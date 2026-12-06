/** Replace a file in one step, so a reader never sees it missing or half-written. */
import { Console, Effect, FileSystem, Option } from "effect";

const permissionBits = 0o1_0000;

/**
 * Replace `file` with what `create` makes: it is made beside `file`, under a
 * name unique to this call, and renamed over it. If `file` already exists as a
 * regular file and the replacement is also a regular file, its permission bits
 * are copied to the replacement before the rename. Any failure removes the
 * temporary path while preserving the primary error.
 */
export const replace = Effect.fn("Atomic.replace")(function* <Failure, Services>(
  file: string,
  create: (temporary: string) => Effect.Effect<void, Failure, Services>,
) {
  const fs = yield* FileSystem.FileSystem;
  const nonce = yield* Effect.sync(() => crypto.randomUUID());
  const temporary = `${file}.${String(process.pid)}.${nonce}`;
  const existingMode = yield* fs.lstat(file).pipe(
    Effect.map((info) =>
      info.type === "File" ? Option.some(info.mode % permissionBits) : Option.none<number>(),
    ),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(Option.none<number>())),
  );
  yield* create(temporary).pipe(
    Effect.andThen(
      Option.match(existingMode, {
        onNone: () => Effect.void,
        onSome: (mode) =>
          fs
            .lstat(temporary)
            .pipe(
              Effect.flatMap((info) =>
                info.type === "File" ? fs.chmod(temporary, mode) : Effect.void,
              ),
            ),
      }),
    ),
    Effect.andThen(fs.rename(temporary, file)),
    Effect.onError(() =>
      fs
        .remove(temporary, { force: true })
        .pipe(
          Effect.catch((cleanupError) =>
            Console.error(`Atomic.replace: failed to remove ${temporary}: ${cleanupError.message}`),
          ),
        ),
    ),
  );
});
