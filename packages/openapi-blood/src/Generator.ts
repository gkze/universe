/**
 * Rebuild in a fresh workspace. Only a complete, verified executable leaves it.
 */
import { Effect, FileSystem, Path } from "effect";
import { InvalidGraph, digest } from "#Native";
import { prepare } from "#Inputs";

export type Options = { readonly workspace: string; readonly output?: string };

const executable = 0o755;
const modeRange = 0o1_0000;

const compile = Effect.fn("generator.compile")(function* (
  input: Effect.Success<ReturnType<typeof prepare>>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const built = path.join(yield* fs.makeTempDirectoryScoped(), "compiler");
  yield* input.compile(built);
  if ((yield* fs.lstat(built)).type !== "File" || (yield* fs.stat(built)).size === 0n) {
    return yield* new InvalidGraph({ message: "Expected a nonempty generator executable" });
  }
  return yield* fs.readFile(built);
});

const install = Effect.fn("generator.install")(function* (output: string, bytes: Uint8Array) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const binary = path.join(output, "bin/openapi-blood");
  yield* fs.makeDirectory(output);
  yield* fs.makeDirectory(path.join(output, "bin"));
  yield* fs.writeFile(binary, bytes, { flag: "wx" });
  yield* fs.chmod(binary, executable);
  if (
    digest(yield* fs.readFile(binary)) !== digest(bytes) ||
    (yield* fs.stat(binary)).mode % modeRange !== executable
  ) {
    return yield* new InvalidGraph({ message: "Generator copy changed" });
  }
  return binary;
});

export const buildGenerator = Effect.fn("generator.build")(function* (options: Options) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const output = options.output ?? path.join(yield* fs.makeTempDirectoryScoped(), "package");
  if (!path.isAbsolute(output) || (yield* fs.exists(output))) {
    return yield* new InvalidGraph({ message: "Expected a fresh absolute package destination" });
  }
  const input = yield* prepare(yield* fs.realPath(options.workspace), import.meta.path);
  const bytes = yield* compile(input);
  const binary = yield* install(output, bytes);
  return {
    path: binary,
    identity: digest(bytes),
    settings: input.settings,
    closure: input.records,
    action: digest(JSON.stringify([input.id, input.context, input.inputs])),
  };
});
