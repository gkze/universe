/**
 * Prepare the exact lint binaries and policies shipped with the app.
 */
import { Data, Effect, FileSystem, Path } from "effect";
import type { CargoProduct } from "#Cargo";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";

const execMode = 0o755;
const policyFiles = ["oxfmtrc.json", "oxlintrc.json"] as const;

export class MissingToolchainError extends Data.TaggedError("MissingToolchainError")<{
  readonly message: string;
}> {}

const findNativeTsrsDir = Effect.fn("meerkat.findNativeTsrsDir")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const tsrsRoot = (yield* Run.text(
    ChildProcess.make("mise", ["where", "npm:tsrs"], { extendEnv: true, stdin: "ignore" }),
    { trim: false },
  )).trim();
  // Follow the compiler's own dependency, even if the store contains other
  // versions of the same native package. Never enumerate mise's internal cache.
  const compiler = yield* fs.realPath(path.join(tsrsRoot, "node_modules", "tsrs"));
  const manifest = yield* Effect.tryPromise({
    try: Bun.resolve.bind(Bun, "@tsrs/darwin-arm64/package.json", compiler),
    catch: () =>
      new MissingToolchainError({ message: `Cannot resolve native tsrs from ${compiler}` }),
  });
  return path.dirname(manifest);
});

const copyLintBins = Effect.fn("meerkat.copyLintBins")(function* (
  lint: CargoProduct,
  binDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const meerkatLintDest = path.join(binDir, lint.name);
  yield* fs.copyFile(lint.path, meerkatLintDest);
  yield* fs.chmod(meerkatLintDest, execMode);
  yield* Effect.forEach(
    [
      { tool: "oxfmt", provider: "http:meerkat-oxfmt", source: "oxfmt-aarch64-apple-darwin" },
      { tool: "oxlint", provider: "http:meerkat-oxlint", source: "oxlint-aarch64-apple-darwin" },
      { tool: "tsrs-lint", provider: "cargo:tsrs_lint", source: "bin/tsrs-lint" },
    ],
    ({ tool, provider, source }) =>
      Effect.gen(function* () {
        const root = (yield* Run.text(
          ChildProcess.make("mise", ["where", provider], { extendEnv: true, stdin: "ignore" }),
          { trim: false },
        )).trim();
        const dest = path.join(binDir, tool);
        yield* fs.copyFile(path.join(root, source), dest);
        yield* fs.chmod(dest, execMode);
      }),
    { discard: true },
  );
});

const copyLintPolicies = Effect.fn("meerkat.copyLintPolicies")(function* (
  pkgRoot: string,
  policyDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const srcDir = path.join(pkgRoot, "Sources", "meerkat-lint", "policy");
  yield* Effect.forEach(
    policyFiles,
    (file) => fs.copyFile(path.join(srcDir, file), path.join(policyDir, file)),
    { discard: true },
  );
});

const stageLintToolchain = Effect.fn("meerkat.stageLintToolchain")(function* (
  pkgRoot: string,
  lint: CargoProduct,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const stagingDir = yield* fs.makeTempDirectoryScoped({ prefix: "meerkat-lint-" });
  const [binDir, policyDir] = [path.join(stagingDir, "bin"), path.join(stagingDir, "policy")];
  yield* Effect.all([
    fs.makeDirectory(binDir, { recursive: true }),
    fs.makeDirectory(policyDir, { recursive: true }),
  ]);
  yield* copyLintBins(lint, binDir);
  yield* copyLintPolicies(pkgRoot, policyDir);
  return stagingDir;
});

export const toolchain = Effect.fn("meerkat.toolchain")((root: string, lint: CargoProduct) =>
  Effect.all({
    lint: stageLintToolchain(root, lint),
    tsrs: findNativeTsrsDir(),
  }),
);
export type Toolchain = Effect.Success<ReturnType<typeof toolchain>>;
