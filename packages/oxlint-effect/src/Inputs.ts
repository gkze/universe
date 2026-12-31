/**
 * Inputs to napi-rs and the package wrapper have different lifetimes.
 * A wrapper edit must never touch Cargo's compilation graph.
 */
import { Effect, FileSystem } from "effect";
import { digest } from "#NativeBuild";
import { resolve } from "#Pins";

export const project = "packages/oxlint-effect";
export const cacheDirectory = (cwd: string): string => `${cwd}/.build/oxlint`;
export const generated = ["native.js", "native.d.ts"] as const;
export const wrappers = ["index.ts", "index.test.ts", "Probe.ts"] as const;
export const fingerprints = Effect.fn("oxlint.fingerprints")(function* (
  directory: string,
  files: readonly string[],
) {
  const fs = yield* FileSystem.FileSystem;
  return Object.fromEntries(
    yield* Effect.forEach(files.toSorted(), (name) =>
      fs.readFile(`${directory}/${name}`).pipe(Effect.map((data) => [name, digest(data)] as const)),
    ),
  );
});

const names = [
  ".cargo/config",
  ".cargo/config.toml",
  "rust-toolchain",
  "rust-toolchain.toml",
  ".editorconfig",
  ".oxfmtrc.json",
  ".oxfmtrc.jsonc",
];
export const configs = ["", "packages/", `${project}/`].flatMap((prefix) =>
  names.map((name) => prefix + name),
);
export const manifests = [
  "Cargo.toml",
  "Cargo.lock",
  `${project}/Cargo.toml`,
  `${project}/build.rs`,
];

const nativeSources = Effect.fn("oxlint.nativeSources")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const files = yield* fs.readDirectory(`${root}/${project}/src`, { recursive: true });
  const present = yield* Effect.filter(configs, (name) => fs.exists(`${root}/${name}`));
  return yield* fingerprints(root, [
    ...present,
    ...manifests,
    ...files.filter((name) => name.endsWith(".rs")).map((name) => `${project}/src/${name}`),
  ]);
});

export const capture = Effect.fn("oxlint.capture")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const cwd = `${root}/${project}`;
  const packageJson = yield* fs.readFileString(`${cwd}/package.json`);
  const info = yield* resolve(
    packageJson,
    yield* fs.readFileString(`${cwd}/Cargo.toml`),
    yield* fs.readFileString(`${root}/Cargo.lock`),
  );
  const sources = yield* nativeSources(root);
  const files = yield* fingerprints(
    cwd,
    wrappers.map((name) => `src/${name}`),
  );
  const wrapper: Readonly<Record<string, string>> = {
    ...files,
    "package.json": digest(packageJson),
  };
  const { name, version, napi: settings } = info.config;
  const inputs = {
    ...sources,
    "package.json#napi": digest(JSON.stringify([name, version, settings])),
  };
  return {
    ...info,
    cwd,
    inputs,
    wrapper,
    cache: cacheDirectory(cwd),
  };
});
export type Source = Effect.Success<ReturnType<typeof capture>>;
