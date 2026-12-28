import { Effect, FileSystem, Path } from "effect";
import { ChildProcess } from "effect/process";
import { EvidenceError } from "#Evidence";
import { Run } from "effected/commands/Run";

const modules = [
  "MeerkatNetworkFilter",
  "MeerkatKit",
  "MeerkatIPC",
  "MeerkatAgent",
  "MeerkatApp",
  "MeerkatDaemon",
];
const suites = [...modules, "ReleaseVersion", "Bundle"];
const swiftInputs = [
  "Events.md",
  "Sources/MeerkatRules",
  "Tools/ReleaseVersion",
  "Tools/Bundler/Archive.swift",
  ...modules.map((name) => `Sources/${name}`),
  ...suites.map((name) => `Tests/${name}Tests`),
];
const root = "packages/meerkat";
const watchdog = "Sources/meerkat-runtime/src/watchdog.rs";
export const nativeInputs = [
  ...swiftInputs.map((file) => `${root}/${file}${file.includes(".") ? "" : "/*.swift"}`),
  `${root}/${watchdog}`,
];

// Exercise the dependency-free targets on a Command Line Tools host. The store
// requires external macros, and the daemon needs the generated Deno bindings.
const manifest = `// swift-tools-version: 6.4
import PackageDescription
let package = Package(name: "Measured", platforms: [.macOS(.v27)], targets: [
    .target(name: "MeerkatRules", dependencies: ["MeerkatKit"]),
    .target(name: "MeerkatDaemon", dependencies: ["MeerkatKit", "MeerkatIPC", "MeerkatNetworkFilter"], sources: ["Effects/PowerAssertions.swift", "Rules/EffectAdmission.swift", "NetworkFilter/NetworkFilterClient.swift"]),
    .target(name: "MeerkatApp", dependencies: ["MeerkatKit", "MeerkatIPC", "MeerkatAgent", "MeerkatNetworkFilter", "MeerkatRules"], sources: ["NetworkFilterSetup.swift", "MetricsModel.swift", "LaunchJobsModel.swift", "SampleLaunchJobs.swift", "DaemonFault.swift", "RuleDryRunModel.swift", "SlidingPlot.swift", "JSONDisplay.swift", "Palette.swift", "RulesModel.swift", "ProcessCardModel.swift", "Sampling.swift", "ExplorerModel.swift"]),
    .target(name: "ReleaseVersion", path: "Tools/ReleaseVersion"),
    .target(name: "bundle", path: "Tools/Bundler", sources: ["Archive.swift"]),
    .testTarget(name: "ReleaseVersionTests", dependencies: ["ReleaseVersion"]),
    .testTarget(name: "BundleTests", dependencies: ["bundle"]),
    .testTarget(name: "MeerkatDaemonTests", dependencies: ["MeerkatDaemon", "MeerkatKit"], sources: ["EffectAdmissionTests.swift", "PowerAssertionsTests.swift", "NetworkFilterClientTests.swift"]),
    .testTarget(name: "MeerkatAppTests", dependencies: ["MeerkatApp", "MeerkatKit", "MeerkatIPC", "MeerkatRules"], sources: ["NetworkFilterStatusTests.swift", "LaunchJobsModelTests.swift", "MetricsFeedTests.swift", "MetricsRetryTests.swift", "RuleDryRunTests.swift", "Support.swift", "RuleFileBoundaryTests.swift"]),
    .target(name: "MeerkatNetworkFilter"),
    .target(name: "MeerkatKit", dependencies: ["MeerkatNetworkFilter"]),
    .target(name: "MeerkatIPC", dependencies: ["MeerkatKit"]),
    .target(name: "MeerkatAgent", dependencies: ["MeerkatIPC", "MeerkatKit"]),
    .testTarget(name: "MeerkatNetworkFilterTests", dependencies: ["MeerkatNetworkFilter"]),
    .testTarget(name: "MeerkatKitTests", dependencies: ["MeerkatKit", "MeerkatNetworkFilter"], exclude: ["SampleStoreTests.swift"]),
    .testTarget(name: "MeerkatIPCTests", dependencies: ["MeerkatIPC", "MeerkatKit", "MeerkatNetworkFilter"]),
    .testTarget(name: "MeerkatAgentTests", dependencies: ["MeerkatAgent", "MeerkatIPC", "MeerkatKit"])
], swiftLanguageModes: [.v6])
`;

const command = (cwd: string, tool: string, args: readonly string[]) =>
  Run.text(ChildProcess.make(tool, args, { cwd, extendEnv: true, stdin: "ignore" }), {
    timeout: "10 minutes",
  });
const scratch = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const cwd = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
  return { fs, path, cwd };
});
const prepare = Effect.gen(function* () {
  const { fs, path, cwd } = yield* scratch;
  yield* fs.makeDirectory(`${cwd}/Sources`);
  yield* fs.makeDirectory(`${cwd}/Tests`);
  yield* fs.makeDirectory(`${cwd}/Tools/Bundler`, { recursive: true });
  yield* fs.writeFileString(`${cwd}/Package.swift`, manifest);
  yield* Effect.forEach(swiftInputs, (file) => fs.copy(`${root}/${file}`, `${cwd}/${file}`));
  return { path, cwd };
});
const swiftProfile = Effect.scoped(
  Effect.gen(function* () {
    const { path, cwd } = yield* prepare;
    yield* command(cwd, "swift", ["test", "-j", "6", "--enable-code-coverage"]);
    const profile = (yield* command(cwd, "swift", [
      "test",
      "--enable-code-coverage",
      "--show-codecov-path",
    ])).trim();
    const products = path.dirname(path.dirname(profile));
    const binaries = suites
      .flatMap((name) => ["-object", `${products}/${name}Tests.xctest/Contents/MacOS/${name}Tests`])
      .slice(1);
    const raw = yield* command(cwd, "xcrun", [
      "llvm-cov",
      "export",
      "-format=lcov",
      `-instr-profile=${path.dirname(profile)}/default.profdata`,
      ...binaries,
      String.raw`-ignore-filename-regex=/(Tests|\.build)/`,
    ]);
    return raw.replaceAll(`SF:${cwd}/`, `SF:${root}/`);
  }),
);

const nightly = ["run", "nightly", "rustc"];
const checkBranches = Effect.fn("policy.branches")(function* (raw: string) {
  if (!raw.includes("BRDA:")) {
    yield* new EvidenceError({ message: "Missing Rust branch coverage" });
  }
  return raw;
});
const watchProfile = Effect.scoped(
  Effect.gen(function* () {
    const { fs, path, cwd } = yield* scratch;
    const source = yield* fs.realPath(`${root}/${watchdog}`);
    const lib = (yield* command(cwd, "rustup", [...nightly, "--print", "target-libdir"])).trim();
    const bin = path.join(path.dirname(lib), "bin");
    yield* command(cwd, "rustup", [
      ...nightly,
      "--edition",
      "2024",
      "--test",
      "-C",
      "instrument-coverage",
      "-Zcoverage-options=branch",
      source,
      "-o",
      "watch",
    ]);
    yield* Run.text(
      ChildProcess.make(`${cwd}/watch`, ["--test-threads", "2"], {
        cwd,
        extendEnv: true,
        stdin: "ignore",
        env: { LLVM_PROFILE_FILE: `${cwd}/watch.profraw` },
      }),
      { timeout: "2 minutes" },
    );
    yield* command(cwd, `${bin}/llvm-profdata`, [
      "merge",
      "-sparse",
      "watch.profraw",
      "-o",
      "watch.profdata",
    ]);
    const raw = yield* command(cwd, `${bin}/llvm-cov`, [
      "export",
      "-format=lcov",
      "-instr-profile=watch.profdata",
      "watch",
    ]);
    return yield* checkBranches(raw.replaceAll(`SF:${source}`, `SF:${root}/${watchdog}`));
  }),
);

export const nativeLanes = [
  {
    suite: "meerkat",
    tool: "swift",
    config:
      "isolated NetworkFilter, Kit without store, IPC, Agent, Rules, selected app models and daemon services, ReleaseVersion and Archive",
    run: swiftProfile,
  },
  {
    suite: "watchdog",
    tool: "rustup",
    config: "nightly rustc standalone test with branch coverage including inline tests",
    run: watchProfile,
    args: [...nightly, "--version"],
  },
] as const;
