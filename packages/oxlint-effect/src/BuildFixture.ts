/**
 * Give both the native mutation tests and the Isomer consumer a private
 * copy of the workspace's Cargo members with an isolated compiler target.
 * The consumer can opt in to checking the tracked bindings on the first run.
 */
import { ConfigProvider, Effect, FileSystem, Path, Schema } from "effect";
import { generated, project, wrappers } from "#Inputs";
import type { Mode } from "#Build";
import { build } from "#Build";
import { toml } from "#Cargo";

// Reuse the owner's input declarations and digest format in external controls.
export { compilation } from "#Cargo";
export { configs, generated, manifests, project, wrappers } from "#Inputs";
export { settings } from "#Host";
export { signature } from "#NativeBuild";

const members = Schema.Array(Schema.String.check(Schema.isPattern(/^packages\/[\w-]+$/u)));
const workspace = Schema.Struct({ workspace: Schema.Struct({ members }) });
const copyCrate = Effect.fn("oxlint.copyCrate")(function* (
  checkout: string,
  root: string,
  member: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const crate = `${checkout}/${member}`;
  const files = yield* fs.readDirectory(`${crate}/src`, { recursive: true });
  const sources = files.filter((name) => name.endsWith(".rs")).map((name) => `src/${name}`);
  const scripts = (yield* fs.exists(`${crate}/build.rs`)) ? ["build.rs"] : [];
  const inputs =
    member === project ? ["package.json", ...wrappers.map((name) => `src/${name}`)] : [];
  yield* Effect.forEach(["Cargo.toml", ...sources, ...scripts, ...inputs], (name) =>
    Effect.gen(function* () {
      const file = `${root}/${member}/${name}`;
      yield* fs.makeDirectory(path.dirname(file), { recursive: true });
      yield* fs.copyFile(`${crate}/${name}`, file);
    }),
  );
});

const workspaceCopy = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const checkout = (yield* Path.Path).resolve(import.meta.dir, "../../..");
  const directory = `${checkout}/${project}/.build`;
  yield* fs.makeDirectory(directory, { recursive: true });
  const root = yield* fs.makeTempDirectoryScoped({ directory, prefix: "mutations-" });
  const manifest = yield* toml(yield* fs.readFileString(`${checkout}/Cargo.toml`));
  const parsed = yield* Schema.decodeUnknownEffect(workspace)(manifest);
  yield* Effect.forEach(parsed.workspace.members, (member) => copyCrate(checkout, root, member));
  yield* Effect.forEach(["Cargo.toml", "Cargo.lock"], (file) =>
    fs.copyFile(`${checkout}/${file}`, `${root}/${file}`),
  );
  return { fs, checkout, root };
});

export const fixture = Effect.gen(function* () {
  const { fs, checkout, root } = yield* workspaceCopy;
  const src = `${root}/${project}/src`;
  const target = `${root}/target`;
  const environment = { CARGO_TARGET_DIR: target, CARGO_BUILD_BUILD_DIR: target };
  const settings = ConfigProvider.fromUnknown(environment);
  const run = (mode: Mode) =>
    build(root, mode).pipe(Effect.provide(ConfigProvider.layerAdd(settings, { asPrimary: true })));
  const tracked = Effect.forEach(generated, (name) =>
    fs.copyFile(`${checkout}/${project}/src/${name}`, `${src}/${name}`),
  );
  const editWrapper = fs.writeFileString(`${src}/index.ts`, "\nexport const changed = true;\n", {
    flag: "a",
  });
  return { fs, root, src, environment, run, tracked, editWrapper };
});
