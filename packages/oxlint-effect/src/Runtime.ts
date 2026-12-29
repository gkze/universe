/**
 * Exercise the package root in another Bun process. No import of #index
 * can load the checkout's old addon in the build process.
 */
import { Effect, FileSystem } from "effect";
import { digest, signature } from "#NativeBuild";
import { fingerprints, generated, wrappers } from "#Inputs";
import type { Addon } from "#Addon";
import { BuildError } from "#Cargo";
import type { Host } from "#Host";
import type { Source } from "#Inputs";

const runtimeManifest = ({ config, crate }: Source) =>
  JSON.stringify({
    name: config.name,
    version: crate.version,
    type: config.type,
    exports: config.exports,
    imports: config.imports,
    dependencies: { ...config.dependencies, oxlint: config.devDependencies.oxlint },
  });

const executable = 0o755;
const readable = 0o644;
const stage = Effect.fn("oxlint.stage")(function* (source: Source, addon: Addon) {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.makeTempDirectoryScoped({ directory: source.cache });
  const directory = `${root}/src`;
  yield* fs.makeDirectory(directory, { mode: executable });
  yield* fs.writeFileString(`${root}/package.json`, runtimeManifest(source));
  yield* Effect.forEach(Object.keys(addon.files), (name) =>
    fs.copyFile(`${addon.directory}/${name}`, `${directory}/${name}`),
  );
  yield* Effect.forEach(wrappers, (name) =>
    fs.copyFile(`${source.cwd}/src/${name}`, `${directory}/${name}`),
  );
  yield* fs.chmod(`${directory}/${addon.binary}`, executable);
  return root;
});

const verifyStage = Effect.fn("oxlint.verifyStage")(function* (
  source: Source,
  addon: Addon,
  root: string,
) {
  const directory = `${root}/src`;
  const expected = {
    ...addon.files,
    ...Object.fromEntries(wrappers.map((name) => [name, source.wrapper[`src/${name}`]])),
  };
  const observed = yield* fingerprints(directory, Object.keys(expected));
  if (Object.entries(expected).some(([name, hash]) => observed[name] !== hash)) {
    return yield* new BuildError({ message: "Package inputs changed during staging" });
  }
  return signature({ ...observed, manifest: digest(runtimeManifest(source)) });
});

export const runtime = Effect.fn("oxlint.runtime")(function* (
  source: Source,
  host: Host,
  addon: Addon,
) {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* stage(source, addon);
  const output = yield* verifyStage(source, addon, root);
  const result = yield* host.test(root);
  yield* fs.remove(`${root}/src/index.test.ts`);
  yield* Effect.forEach(
    ["package.json", "src/index.ts", "src/Probe.ts", ...generated.map((name) => `src/${name}`)],
    (name) => fs.chmod(`${root}/${name}`, readable),
  );
  return { root, output, result };
});
