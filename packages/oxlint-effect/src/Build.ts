/**
 * Setup, drift verification and clean qualification use one recipe.
 * Compilation stays on the host. Publication is an explicit separate effect.
 */
import { Effect, FileSystem } from "effect";
import { cacheDirectory, capture, generated, project } from "#Inputs";
import { claim, signature } from "#NativeBuild";
import { compile, drift } from "#Addon";
import type { Addon } from "#Addon";
import { BuildError } from "#Cargo";
import { bundleFiles } from "#Bundle";
import { host } from "#Host";
import { runtime } from "#Runtime";

type Source = Effect.Success<ReturnType<typeof capture>>;
type Tools = Effect.Success<ReturnType<typeof host>>;
// A package consumer can exercise its own installer against the same clean
// reference. This mode never installs a candidate into the source tree.
type Installer = (
  directory: string,
) => Effect.Effect<
  string,
  unknown,
  FileSystem.FileSystem | Effect.Services<ReturnType<Tools["probe"]>>
>;
export type Mode = "build" | "verify" | "qualify" | { readonly materialize: Installer };

const reference = Effect.fn("oxlint.reference")(function* (
  source: Source,
  tools: Tools,
  expected: { interfaces: string; diagnostics: string; binary: string | undefined },
) {
  const clean = yield* compile(source, tools, true);
  const trial = yield* runtime(source, tools, clean);
  const binary = clean.files[clean.binary];
  if (binary === undefined || binary !== expected.binary) {
    return yield* new BuildError({
      message: `Native addon differs from clean Cargo build (${expected.binary} vs ${binary})`,
    });
  }
  if (clean.interfaces !== expected.interfaces || trial.result !== expected.diagnostics) {
    return yield* new BuildError({
      message: "Clean interfaces or diagnostics differ from the candidate",
    });
  }
  return {
    cargo: clean.cargo,
    interfaces: clean.interfaces,
    diagnostics: trial.result,
    binary,
  };
});

const copyPackage = Effect.fn("oxlint.copyPackage")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const installed = `${yield* fs.makeTempDirectoryScoped({ prefix: "oxlint-installed-" })}/package`;
  yield* fs.copy(directory, installed);
  return installed;
});

const verifyBundle = Effect.fn("oxlint.verifyBundle")(function* (
  directory: string,
  source: Source,
  artifact: Addon,
) {
  const files = yield* bundleFiles(directory);
  if (
    files["src/index.ts"] !== source.wrapper["src/index.ts"] ||
    Object.entries(artifact.files).some(([name, hash]) => files[`src/${name}`] !== hash)
  ) {
    return yield* new BuildError({
      message: "Bundled addon, bindings or wrapper differ from the candidate",
    });
  }
  return signature(files);
});

const packaged = Effect.fn("oxlint.packaged")(function* (
  source: Source,
  tools: Tools,
  request: { root: string; artifact: Addon; expected: string; mode: Mode },
) {
  const directory = yield* tools.bundle(request.root, source, request.artifact.binary);
  const expected = yield* verifyBundle(directory, source, request.artifact);
  const installed =
    typeof request.mode === "string"
      ? yield* copyPackage(directory)
      : yield* request.mode
          .materialize(directory)
          .pipe(
            Effect.mapError(
              (error) =>
                new BuildError({ message: `Package installation failed. ${String(error)}` }),
            ),
          );
  if (signature(yield* bundleFiles(installed)) !== expected) {
    return yield* new BuildError({ message: "Installed package differs from the bundle" });
  }
  const diagnostics = yield* tools.probe(installed);
  if (diagnostics !== request.expected) {
    return yield* new BuildError({
      message: "Installed diagnostic observations differ from the candidate",
    });
  }
  return diagnostics;
});

const install = Effect.fn("oxlint.install")(function* (
  source: Source,
  directory: string,
  names: readonly string[],
) {
  const fs = yield* FileSystem.FileSystem;
  const stage = yield* fs.makeTempDirectoryScoped({ directory: source.cache });
  for (const name of names) {
    yield* fs.copyFile(`${directory}/src/${name}`, `${stage}/${name}`);
    yield* fs.rename(`${stage}/${name}`, `${source.cwd}/src/${name}`);
  }
});

const confirm = Effect.fn("oxlint.confirm")(function* (
  root: string,
  source: Source,
  generatedFiles: Effect.Success<ReturnType<typeof compile>> | undefined,
) {
  const latest = yield* capture(root);
  if (
    signature(source.inputs) !== signature(latest.inputs) ||
    signature(source.wrapper) !== signature(latest.wrapper)
  ) {
    yield* new BuildError({ message: "Inputs changed during the Oxlint build" });
  }
  if (generatedFiles !== undefined) {
    yield* drift(source, generatedFiles);
  }
});

export const recipe = Effect.fn("oxlint.recipe")(function* (
  root: string,
  { mode }: { mode: Mode },
  tools: Tools,
) {
  const source = yield* capture(root);
  const artifact = yield* compile(source, tools, false);
  const candidate = yield* runtime(source, tools, artifact);
  const qualify = mode === "qualify" || typeof mode !== "string";
  const comparison = qualify
    ? yield* reference(source, tools, {
        interfaces: artifact.interfaces,
        diagnostics: candidate.result,
        binary: artifact.files[artifact.binary],
      })
    : undefined;
  const installedDiagnostics = qualify
    ? yield* packaged(source, tools, {
        mode,
        root: candidate.root,
        artifact,
        expected: candidate.result,
      })
    : undefined;
  yield* confirm(root, source, mode === "build" ? undefined : artifact);
  if (typeof mode === "string") {
    yield* install(
      source,
      candidate.root,
      mode === "build" ? [...generated, artifact.binary] : [artifact.binary],
    );
  }
  return {
    diagnostics: candidate.result,
    interfaces: artifact.interfaces,
    binary: artifact.files[artifact.binary],
    cargo: artifact.cargo,
    revision: source.revision,
    comparison,
    installedDiagnostics,
  };
});

export const build = Effect.fn("oxlint.build")(function* (root: string, mode: Mode) {
  const fs = yield* FileSystem.FileSystem;
  const cwd = `${root}/${project}`;
  const cache = cacheDirectory(cwd);
  yield* fs.makeDirectory(cache, { recursive: true });
  yield* claim(cache);
  return yield* recipe(root, { mode }, yield* host(cwd));
}, Effect.scoped);
