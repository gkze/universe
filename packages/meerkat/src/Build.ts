/**
 * Build, test, assemble, sign, and optionally install Meerkat.app using
 * Cargo, SwiftPM, and Meerkat's Bundler.
 */
import { Console, Data, Effect, FileSystem, Option, Path } from "effect";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import type { Toolchain } from "#LintToolchain";
import { buildSwiftTargets } from "#ReleaseResources";
import { environment } from "#Environment";
import { writeNotices } from "#Notices";

class InvalidPackage extends Data.TaggedError("InvalidPackage")<{ readonly message: string }> {}

export const appVersion = "0.2.0-alpha.5";
export const releaseArchive = `build/Meerkat-${appVersion}.zip`;

export type BuildOptions = {
  readonly install: boolean;
  readonly identity: Option.Option<string>;
  readonly installDestination: Option.Option<string>;
  readonly assembleOnly: boolean;
  readonly output: Option.Option<string>;
};

// These are also the roots of the shipped resource closure. The bundler
// itself, release tooling and test products never supply app resources.
const shipped = {
  "--app": "MeerkatApp",
  "--cli": "meerkat",
  "--daemon": "meerkatd",
  "--network-filter": "MeerkatNetworkFilterExtension",
} as const;

const signedOptions = (options: BuildOptions) => [
  ...(Option.isSome(options.identity) ? ["--identity", options.identity.value] : []),
  ...(options.install ? ["--install"] : []),
  ...(Option.isSome(options.installDestination)
    ? ["--install-destination", options.installDestination.value]
    : []),
];

const assembly = Effect.fn("meerkat.assembly")(function* (destination: string) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const output = path.resolve(destination);
  if (yield* fs.exists(output)) {
    return yield* new InvalidPackage({ message: "Choose a fresh output directory for assembly" });
  }
  return { kind: "assemble", output } as const;
});

export const bundleOptions = Effect.fn("meerkat.bundleOptions")(function* (
  options: BuildOptions,
  distribute: boolean,
) {
  const flags = signedOptions(options);
  if (options.assembleOnly) {
    if (
      distribute ||
      flags.length > 0 ||
      Option.isNone(options.output) ||
      options.output.value === ""
    ) {
      return yield* new InvalidPackage({
        message:
          "--assemble-only requires --output and excludes identity, installation and release",
      });
    }
    return yield* assembly(options.output.value);
  }
  if (Option.isSome(options.output)) {
    return yield* new InvalidPackage({ message: "--output requires --assemble-only" });
  }
  return distribute ? ({ kind: "release", flags } as const) : ({ kind: "sign", flags } as const);
});
type Publication = Effect.Success<ReturnType<typeof bundleOptions>>;

// Keep assembly independent of both the release credentials and any signing
// settings in the caller's environment. Only a release can invoke Infisical.
export const runBundler = Effect.fn("meerkat.runBundler")(function* (
  cwd: string,
  command: readonly [string, ...string[]],
  publication: Publication,
) {
  if (publication.kind === "assemble") {
    const [program, ...args] = command;
    const env = yield* environment("swift");
    const child = ChildProcess.make(
      program,
      [...args, "--assemble-only", "--output", publication.output],
      {
        cwd,
        env,
        extendEnv: false,
        detached: false,
        stdin: "ignore",
        stdout: "inherit",
        stderr: "inherit",
      },
    );
    yield* Run.text(child);
  } else if (publication.kind === "release") {
    yield* Run.terminal(
      [
        "infisical",
        "run",
        "--env",
        "prod",
        "--path",
        "/meerkat",
        "--",
        ...command,
        ...publication.flags,
        "--notarize",
        "--archive",
        releaseArchive,
      ],
      { cwd },
    );
  } else {
    yield* Run.terminal([...command, ...publication.flags], { cwd });
  }
});

export const assembleBundle = Effect.fn("meerkat.assembleBundle")(function* (
  pkgRoot: string,
  tools: Toolchain,
  request: { readonly publication: Publication; readonly minimumMacOS: string },
) {
  const path = yield* Path.Path;
  const names = Object.values(shipped);
  const { bin, resources } = yield* buildSwiftTargets(pkgRoot, names);
  const developerDir = (yield* Run.text(
    ChildProcess.make("xcode-select", ["-p"], { extendEnv: true, stdin: "ignore" }),
    { trim: false },
  )).trim();
  const bundlerArgs: readonly [string, ...string[]] = [
    path.join(bin, "bundle"),
    ...Object.entries(shipped).flatMap(([flag, product]) => [flag, path.join(bin, product)]),
    ...resources.flatMap((bundle) => ["--resource-bundle", bundle]),
    "--typescript",
    tools.tsrs,
    "--runtime-types",
    path.join(pkgRoot, "Sources", "meerkat-rules", "deno.d.ts"),
    "--lint-toolchain",
    tools.lint,
    "--notices",
    yield* writeNotices(pkgRoot, tools.tsrs),
    "--app-version",
    appVersion,
    "--minimum-system-version",
    request.minimumMacOS,
    "--developer-dir",
    developerDir,
  ];
  yield* Console.log("==> Assembling Meerkat.app");
  yield* runBundler(pkgRoot, bundlerArgs, request.publication);
});

export const packageRoot = Effect.fn("meerkat.packageRoot")(function* () {
  const path = yield* Path.Path;
  return path.resolve(import.meta.dir, "..");
});

export const planRelease = Effect.fn("meerkat.planRelease")(function* () {
  const output = yield* Run.text(
    ChildProcess.make(
      "swift",
      ["run", "--force-resolved-versions", "release", "plan", "--version", appVersion],
      {
        extendEnv: true,
        stdin: "ignore",
        cwd: yield* packageRoot(),
      },
    ),
    { trim: false },
  );
  yield* Console.log(output.trim());
});

export const testSuite = Effect.fn("meerkat.testSuite")(function* <Failure, Services>(
  pkgRoot: string,
  prerequisites: Effect.Effect<Toolchain, Failure, Services>,
) {
  const tools = yield* prerequisites;
  const path = yield* Path.Path;
  const args = ["--force-resolved-versions", "--package-path", pkgRoot];
  const query = ChildProcess.make("swift", ["build", ...args, "--show-bin-path"], {
    cwd: pkgRoot,
    extendEnv: true,
    stdin: "ignore",
  });
  const bin = (yield* Run.text(query)).trim();
  if (!path.isAbsolute(bin)) {
    yield* new InvalidPackage({ message: "Expected the SwiftPM debug product directory" });
  }
  yield* Console.log("==> Running Swift tests");
  yield* Run.terminal(["swift", "test", ...args], {
    cwd: pkgRoot,
    env: {
      MEERKAT_TSRS: path.join(tools.tsrs, "tsrs"),
      MEERKAT_CLI: path.join(bin, shipped["--cli"]),
      MEERKAT_LINT_TOOLCHAIN: tools.lint,
      MEERKAT_FORMAT_POLICY: path.join(
        pkgRoot,
        "Sources",
        "meerkat-lint",
        "policy",
        "oxfmtrc.json",
      ),
      MEERKAT_RUNTIME_TYPES: path.join(pkgRoot, "Sources", "meerkat-rules", "deno.d.ts"),
    },
  });
});
