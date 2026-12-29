/**
 * Cargo's V8 build script accepts a compressed local archive. Download only
 * on a cache miss and expose a path only after checking the pinned bytes.
 */
import { Config, Effect, FileSystem, Option, Path, Stream } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { RuntimeInputError, verifyV8 } from "#RuntimeInputs";
import { v8 } from "#V8";

const ownerOnly = 0o700;
const readOnly = 0o400;
const download = Effect.fn("meerkat.downloadV8")(
  function* (directory: string, destination: string) {
    const fs = yield* FileSystem.FileSystem;
    const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
    const staging = yield* fs.makeTempDirectoryScoped({ directory });
    const file = `${staging}/archive.gz`;
    const response = yield* client.get(v8.url);
    yield* Stream.run(response.stream, fs.sink(file));
    yield* verifyV8(file);
    yield* fs.chmod(file, readOnly);
    yield* fs.rename(file, destination);
    return destination;
  },
  Effect.scoped,
  Effect.timeout("10 minutes"),
);

const checked = Effect.fn("meerkat.checkedV8")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const resolved = yield* fs.realPath(file);
  if ((yield* fs.stat(resolved)).type !== "File") {
    return yield* new RuntimeInputError({ message: "Expected a regular V8 archive file" });
  }
  yield* verifyV8(resolved);
  return resolved;
});

const cached = Effect.fn("meerkat.cachedV8")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = path.resolve(root, ".build/v8");
  const destination = path.join(directory, `${v8.checksum.slice("sha256:".length)}.a.gz`);
  yield* fs.makeDirectory(directory, { recursive: true, mode: ownerOnly });
  return (yield* fs.exists(destination))
    ? yield* checked(destination)
    : yield* download(directory, destination);
});

export const archiveWithHttp = Effect.fn("meerkat.archiveWithHttp")(function* (
  root: string,
  host: string,
) {
  if (host !== v8.target) {
    return yield* new RuntimeInputError({ message: `No pinned V8 archive for ${host}` });
  }
  const path = yield* Path.Path;
  const supplied = yield* Config.option(Config.String("RUSTY_V8_ARCHIVE"));
  return Option.isSome(supplied)
    ? yield* checked(path.resolve(root, supplied.value))
    : yield* cached(root);
});

const architecture = process.arch === "arm64" ? "aarch64" : process.arch;
const platform = process.platform === "darwin" ? "apple-darwin" : process.platform;
export const archive = Effect.fn("meerkat.archive")((root: string) =>
  archiveWithHttp(root, `${architecture}-${platform}`).pipe(Effect.provide(FetchHttpClient.layer)),
);
