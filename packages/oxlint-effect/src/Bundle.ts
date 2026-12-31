/**
 * Ship the wrapper and its runtime closure together. Keep the napi-rs
 * loader external so createRequire resolves its sibling platform binary.
 * The probe exercises the same package entrypoint a consumer imports.
 */
import { Effect, FileSystem } from "effect";
import { fingerprints, generated } from "#Inputs";
import { BuildError } from "#Cargo";
import type { Source } from "#Inputs";

const layout = ["package.json", "src"];
const sourceNames = Effect.fn("oxlint.sourceNames")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  if ((yield* fs.lstat(root)).type !== "Directory") {
    return yield* new BuildError({ message: "Expected a package directory" });
  }
  const entries = yield* fs.readDirectory(root);
  if (
    entries.length !== layout.length ||
    !layout.every((name) => entries.includes(name)) ||
    (yield* fs.lstat(`${root}/src`)).type !== "Directory"
  ) {
    return yield* new BuildError({ message: "Expected a package manifest and source directory" });
  }
  return yield* fs.readDirectory(`${root}/src`);
});

// Include every emitted chunk. Installation may change permissions, but a
// package must retain the same regular files, names, and bytes.
export const bundleFiles = Effect.fn("oxlint.bundleFiles")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const names = yield* sourceNames(root);
  const paths = ["package.json", ...names.map((name) => `src/${name}`)];
  for (const path of paths) {
    if ((yield* fs.lstat(`${root}/${path}`)).type !== "File") {
      return yield* new BuildError({ message: `Expected a regular package file at ${path}` });
    }
  }
  return yield* fingerprints(root, paths);
});

const bundleScripts = Effect.fn("oxlint.bundleScripts")(function* (stage: string, outdir: string) {
  const root = `${stage}/src`;
  const options: Bun.BuildConfig = {
    entrypoints: [`${root}/index.ts`, `${root}/Probe.ts`],
    root,
    outdir,
    external: ["#native", "#index"],
    target: "bun",
    format: "esm",
    splitting: true,
    minify: true,
    throw: false,
  };
  const result = yield* Effect.tryPromise({
    // oxlint-disable-next-line typescript/promise-function-async -- Effect owns the bundler promise.
    try: () => Bun.build(options),
    catch: (cause) => new BuildError({ message: String(cause) }),
  });
  if (!result.success) {
    yield* new BuildError({ message: result.logs.map(String).join("\n") });
  }
});
const manifest = ({ config, crate }: Source) =>
  JSON.stringify({
    name: config.name,
    version: crate.version,
    type: config.type,
    exports: { ".": { types: config.exports["."], default: "./src/index.js" } },
    imports: { "#native": config.imports["#native"], "#index": "./src/index.js" },
    peerDependencies: { ...config.dependencies, oxlint: config.devDependencies.oxlint },
  });
const executable = 0o755;
const readable = 0o644;
export const bundle = Effect.fn("oxlint.bundle")(function* (
  stage: string,
  source: Source,
  binary: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "oxlint-package-" });
  const directory = `${root}/src`;
  yield* fs.makeDirectory(directory, { mode: executable });
  yield* bundleScripts(stage, directory);
  yield* fs.writeFileString(`${root}/package.json`, manifest(source), { mode: readable });
  yield* Effect.forEach(["index.ts", ...generated, binary], (name) =>
    fs.copyFile(`${stage}/src/${name}`, `${directory}/${name}`),
  );
  yield* Effect.forEach(yield* fs.readDirectory(directory), (name) =>
    fs.chmod(`${directory}/${name}`, name === binary ? executable : readable),
  );
  return root;
});
