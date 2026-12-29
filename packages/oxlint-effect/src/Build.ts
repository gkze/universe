/**
 * Setup, drift verification and clean qualification use one recipe.
 * Compilation stays on the host. Publication is an explicit separate effect.
 */
import { Effect, FileSystem } from "effect";
import { cacheDirectory, capture, generated, project } from "#Inputs";
import { claim, signature } from "#NativeBuild";
import { compile, drift } from "#Addon";
import { BuildError } from "#Cargo";
import { host } from "#Host";
import { runtime } from "#Runtime";

type Source = Effect.Success<ReturnType<typeof capture>>;
type Tools = Effect.Success<ReturnType<typeof host>>;
export type Mode = "build" | "verify" | "qualify";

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
    interfaces: clean.interfaces,
    diagnostics: trial.result,
    binary,
  };
});

const packaged = Effect.fn("oxlint.packaged")(function* (
  source: Source,
  tools: Tools,
  request: { root: string; binary: string; expected: string },
) {
  const directory = yield* tools.bundle(request.root, source, request.binary);
  const fs = yield* FileSystem.FileSystem;
  const installed = `${yield* fs.makeTempDirectoryScoped({ prefix: "oxlint-installed-" })}/package`;
  yield* fs.copy(directory, installed);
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
  const comparison =
    mode === "qualify"
      ? yield* reference(source, tools, {
          interfaces: artifact.interfaces,
          diagnostics: candidate.result,
          binary: artifact.files[artifact.binary],
        })
      : undefined;
  const installedDiagnostics =
    mode === "qualify"
      ? yield* packaged(source, tools, {
          root: candidate.root,
          binary: artifact.binary,
          expected: candidate.result,
        })
      : undefined;
  yield* confirm(root, source, mode === "build" ? undefined : artifact);
  yield* install(
    source,
    candidate.root,
    mode === "build" ? [...generated, artifact.binary] : [artifact.binary],
  );
  return {
    diagnostics: candidate.result,
    interfaces: artifact.interfaces,
    binary: artifact.files[artifact.binary],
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
