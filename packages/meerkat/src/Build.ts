/**
 * Build, test, assemble, sign, and optionally install Meerkat.app using
 * Cargo, SwiftPM, and Meerkat's Bundler.
 */
import * as Subprocess from "@universe/effect-bun/Subprocess";
import { Console, Data, Effect, FileSystem, Option, Path } from "effect";

export const appVersion = "0.2.0-alpha.5";
const minimumMacos = "27.0";
const execMode = 0o755;
const swiftTargets = ["MeerkatApp", "meerkatd", "MeerkatNetworkFilterExtension", "bundle"] as const;
const policyFiles = ["oxfmtrc.json", "oxlintrc.json"] as const;

export class MissingToolchainError extends Data.TaggedError("MissingToolchainError")<{
  readonly message: string;
}> {}

export type BuildOptions = {
  readonly install: boolean;
  readonly identity: Option.Option<string>;
  readonly installDestination: Option.Option<string>;
};

/**
 * POSIX single-quote escaping safe for `/bin/sh` wrappers (no `$` or backtick expansion).
 *
 * @param value - Raw string argument or path to quote.
 * @returns Single-quoted shell token.
 */
export const shellQuote = (value: string): string => `'${value.replaceAll("'", String.raw`'\''`)}'`;

const resolveMiseBin = (name: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const bin = (yield* Subprocess.output(["mise", "which", name])).trim();
    return yield* fs.realPath(bin);
  });

const findNativeTsrsDir = Effect.fn("meerkat.findNativeTsrsDir")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const tsrsRoot = (yield* Subprocess.output(["mise", "where", "npm:tsrs"])).trim();
  const miseDir = path.join(tsrsRoot, "node_modules", ".mise");
  const entries = yield* fs.readDirectory(miseDir);
  const darwinPkg = entries.find((entry) => entry.startsWith("@tsrs+darwin-arm64@"));
  if (darwinPkg === undefined) {
    return yield* new MissingToolchainError({
      message: `@tsrs/darwin-arm64 not found under ${miseDir}`,
    });
  }
  return path.join(miseDir, darwinPkg, "node_modules", "@tsrs", "darwin-arm64");
});

const writeNodeWrapper = (nodeDir: string, binPath: string, dest: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const content = `#!/bin/sh\nexport PATH=${shellQuote(nodeDir)}:"$PATH"\nexec ${shellQuote(binPath)} "$@"\n`;
    yield* fs.writeFileString(dest, content);
    yield* fs.chmod(dest, execMode);
  });

const copyLintBins = Effect.fn("meerkat.copyLintBins")(function* (pkgRoot: string, binDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const [nodeBin, oxfmtBin, oxlintBin, tsrsLintBin] = yield* Effect.all([
    resolveMiseBin("node"),
    resolveMiseBin("oxfmt"),
    resolveMiseBin("oxlint"),
    resolveMiseBin("tsrs-lint"),
  ]);
  const nodeDir = path.dirname(nodeBin);
  const meerkatLintDest = path.join(binDir, "meerkat-lint");
  yield* fs.copyFile(path.join(pkgRoot, "target", "release", "meerkat-lint"), meerkatLintDest);
  yield* fs.chmod(meerkatLintDest, execMode);
  const wrappers: readonly (readonly [string, string])[] = [
    [oxfmtBin, path.join(binDir, "oxfmt")],
    [oxlintBin, path.join(binDir, "oxlint")],
    [tsrsLintBin, path.join(binDir, "tsrslint")],
  ];
  yield* Effect.forEach(wrappers, ([script, dest]) => writeNodeWrapper(nodeDir, script, dest), {
    discard: true,
  });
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

const stageLintToolchain = Effect.fn("meerkat.stageLintToolchain")(function* (pkgRoot: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const stagingDir = path.join(pkgRoot, ".build", "lint-toolchain");
  const [binDir, policyDir] = [path.join(stagingDir, "bin"), path.join(stagingDir, "policy")];
  yield* fs.remove(stagingDir, { recursive: true, force: true });
  yield* Effect.all([
    fs.makeDirectory(binDir, { recursive: true }),
    fs.makeDirectory(policyDir, { recursive: true }),
  ]);
  yield* copyLintBins(pkgRoot, binDir);
  yield* copyLintPolicies(pkgRoot, policyDir);
  return stagingDir;
});

const buildRustCrates = Effect.fn("meerkat.buildRustCrates")(function* (pkgRoot: string) {
  const path = yield* Path.Path;
  yield* Console.log("==> Building Rust crates (meerkat-runtime, meerkat-lint)");
  yield* Subprocess.run([
    "cargo",
    "build",
    "--release",
    "--manifest-path",
    path.join(pkgRoot, "Cargo.toml"),
    "-p",
    "meerkat-runtime",
    "-p",
    "meerkat-lint",
  ]);
});

const buildSwiftTargets = Effect.fn("meerkat.buildSwiftTargets")(function* (pkgRoot: string) {
  yield* Console.log("==> Building Swift release targets");
  // Uses mise's swift toolchain and SDKROOT from packages/mise-apple-sdk
  // (apple-sdk:macos), avoiding /usr/bin/xcrun's host Xcode/CLT swift.
  yield* Subprocess.run([
    "swift",
    "build",
    "-c",
    "release",
    "--package-path",
    pkgRoot,
    "--product",
    "meerkat",
  ]);
  yield* Effect.forEach(
    swiftTargets,
    (target) =>
      Subprocess.run([
        "swift",
        "build",
        "-c",
        "release",
        "--package-path",
        pkgRoot,
        "--target",
        target,
      ]),
    { discard: true },
  );
});

const assembleBundle = Effect.fn("meerkat.assembleBundle")(function* (
  pkgRoot: string,
  options: BuildOptions,
) {
  const path = yield* Path.Path;
  const releaseBinDir = path.join(pkgRoot, ".build", "release");
  const lintToolchainDir = yield* stageLintToolchain(pkgRoot);
  const tsrsDir = yield* findNativeTsrsDir();
  const developerDir = (yield* Subprocess.output(["xcode-select", "-p"])).trim();
  const optionalArgs: readonly string[] = [
    ...(Option.isSome(options.identity) ? ["--identity", options.identity.value] : []),
    ...(options.install ? ["--install"] : []),
    ...(Option.isSome(options.installDestination)
      ? ["--install-destination", options.installDestination.value]
      : []),
  ];
  const bundlerArgs: Subprocess.Argv = [
    path.join(releaseBinDir, "bundle"),
    "--app",
    path.join(releaseBinDir, "MeerkatApp"),
    "--cli",
    path.join(releaseBinDir, "meerkat"),
    "--daemon",
    path.join(releaseBinDir, "meerkatd"),
    "--network-filter",
    path.join(releaseBinDir, "MeerkatNetworkFilterExtension"),
    "--typescript",
    tsrsDir,
    "--runtime-types",
    path.join(pkgRoot, "Sources", "meerkat-rules", "deno.d.ts"),
    "--lint-toolchain",
    lintToolchainDir,
    "--notices",
    path.join(pkgRoot, "LICENSE"),
    "--app-version",
    appVersion,
    "--minimum-system-version",
    minimumMacos,
    "--developer-dir",
    developerDir,
    ...optionalArgs,
  ];
  yield* Console.log("==> Assembling Meerkat.app");
  yield* Subprocess.run(bundlerArgs, { cwd: pkgRoot });
});

export const packageRoot = Effect.fn("meerkat.packageRoot")(function* () {
  const path = yield* Path.Path;
  return path.resolve(import.meta.dir, "..");
});

export const buildMeerkat = Effect.fn("meerkat.build")(function* (options: BuildOptions) {
  const pkgRoot = yield* packageRoot();
  yield* buildRustCrates(pkgRoot);
  yield* buildSwiftTargets(pkgRoot);
  yield* assembleBundle(pkgRoot, options);
});

export const testMeerkat = Effect.fn("meerkat.test")(function* () {
  const path = yield* Path.Path;
  const pkgRoot = yield* packageRoot();
  const tsrsDir = yield* findNativeTsrsDir();
  const tsrsBin = path.join(tsrsDir, "tsrs");
  yield* Console.log("==> Running Rust clippy and tests");
  yield* Subprocess.run(
    ["cargo", "clippy", "--workspace", "--locked", "--all-targets", "--", "-D", "warnings"],
    { cwd: pkgRoot },
  );
  yield* Subprocess.run(["cargo", "test", "--workspace", "--locked"], {
    cwd: pkgRoot,
    env: { NO_COLOR: "1" },
  });
  yield* Console.log("==> Running Swift tests");
  yield* Subprocess.run(["swift", "test", "--package-path", pkgRoot], {
    cwd: pkgRoot,
    env: { MEERKAT_TSRS: tsrsBin },
  });
});
