/** Effect tests under `bun test`, with Bun's platform services and a scope. */
import { Effect, FileSystem, Path } from "effect";
import { BunServices } from "@effect/platform-bun";
import type { Scope } from "effect";
import { test } from "bun:test";

/**
 * A test whose body is an Effect: it runs with Bun's services, and its scope
 * closes (removing {@link temporaryDirectory}) when it ends. A failure fails
 * the test.
 * @param name - The test's name.
 * @param body - Makes the test's Effect.
 */
export const effect = <Failure>(
  name: string,
  body: () => Effect.Effect<void, Failure, BunServices.BunServices | Scope.Scope>,
): void => {
  // oxlint-disable-next-line typescript/promise-function-async -- bun:test awaits the Promise Effect.runPromise returns; Effect code avoids async/await.
  test(name, () =>
    Effect.runPromise(body().pipe(Effect.scoped, Effect.provide(BunServices.layer))),
  );
};

/** A fresh directory (its real path), removed when the test ends. */
export const temporaryDirectory = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.makeTempDirectoryScoped().pipe(Effect.flatMap(fs.realPath));
});

/** Write `text` to `file`, creating its directory; returns `file`. */
export const writeFile = Effect.fn("Testing.writeFile")(function* (file: string, text: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(path.dirname(file), { recursive: true });
  yield* fs.writeFileString(file, text);
  return file;
});
