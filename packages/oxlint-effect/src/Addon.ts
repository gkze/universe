/**
 * Collect the host's addon, loader and declarations as one output and
 * check generated files before the recipe permits installation.
 */
import { Effect, FileSystem } from "effect";
import { digest, signature } from "#NativeBuild";
import { fingerprints, generated } from "#Inputs";
import { BuildError } from "#Cargo";
import type { Host } from "#Host";
import type { Source } from "#Inputs";

const readAddon = Effect.fn("oxlint.output")(function* (source: Source, directory: string) {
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
    return yield* new BuildError({
      message: "Expected a single Node-API binary and generated interfaces",
    });
  }
  const files = yield* fingerprints(directory, [...generated, binary]);
  const interfaces = signature(
    Object.fromEntries(Object.entries(files).filter(([name]) => name !== binary)),
  );
  return { binary, directory, files, interfaces };
});
export type Addon = Effect.Success<ReturnType<typeof readAddon>>;

export const compile = Effect.fn("oxlint.buildAddon")(function* (
  source: Source,
  host: Host,
  clean: boolean,
) {
  const fs = yield* FileSystem.FileSystem;
  const temporary = yield* fs.makeTempDirectoryScoped({ directory: source.cache });
  const out = `${temporary}/out`;
  yield* fs.makeDirectory(out);
  const cargo = yield* host.compile(out, clean ? `${temporary}/target` : undefined);
  const artifact = yield* readAddon(source, out);
  if (clean && cargo.addonFresh) {
    return yield* new BuildError({ message: "Clean Cargo target reused the addon" });
  }
  return { ...artifact, cargo };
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
