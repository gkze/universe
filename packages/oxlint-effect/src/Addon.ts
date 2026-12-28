import { Effect, FileSystem, Option } from "effect";
import { digest, signature } from "#NativeBuild";
import { fingerprints, generated } from "#Inputs";
import { BuildError } from "#Cargo";
import type { Host } from "#Host";
import type { Source } from "#Inputs";

const read = Effect.fn("oxlint.output")(function* (source: Source, directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const names = (yield* fs.exists(directory)) ? yield* fs.readDirectory(directory) : [];
  const binaries = names.filter(
    (name) => name.startsWith(`${source.config.napi.binaryName}.`) && name.endsWith(".node"),
  );
  const [binary] = binaries;
  if (
    binary === undefined ||
    binaries.length !== 1 ||
    generated.some((name) => !names.includes(name))
  ) {
    return Option.none();
  }
  const files = yield* fingerprints(directory, [...generated, binary]);
  const interfaces = signature(
    Object.fromEntries(Object.entries(files).filter(([name]) => name !== binary)),
  );
  return Option.some({ binary, directory, files, interfaces, output: signature(files) });
});
export type Addon = Option.Option.Value<Effect.Success<ReturnType<typeof read>>>;

export const compile = Effect.fn("oxlint.buildAddon")(function* (
  source: Source,
  host: Host,
  clean: boolean,
) {
  const fs = yield* FileSystem.FileSystem;
  const temporary = yield* fs.makeTempDirectoryScoped({ directory: source.cache });
  const out = `${temporary}/out`;
  yield* fs.makeDirectory(out);
  yield* host.compile(out, clean ? `${temporary}/target` : undefined);
  const artifact = Option.getOrUndefined(yield* read(source, out));
  if (artifact === undefined) {
    return yield* new BuildError({
      message: "Expected a single Node-API binary and generated interfaces",
    });
  }
  return artifact;
});

export const drift = Effect.fn("oxlint.drift")(function* (source: Source, artifact: Addon) {
  const fs = yield* FileSystem.FileSystem;
  for (const name of generated) {
    const file = `${source.cwd}/src/${name}`;
    if (!(yield* fs.exists(file)) || digest(yield* fs.readFile(file)) !== artifact.files[name]) {
      yield* new BuildError({ message: `Stale ${name}. Run mise run oxlint-effect:build` });
    }
  }
});
