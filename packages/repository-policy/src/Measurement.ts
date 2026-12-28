import { Clock, Effect, FileSystem, Schema } from "effect";
import { EvidenceError, Profile, digest, emit } from "#Evidence";
import { generatedInputs, rustInputs, rustLanes } from "#RustCoverage";
import { nativeInputs, nativeLanes } from "#NativeCoverage";
import { ChildProcess } from "effect/process";
import type { Observation } from "#Evidence";
import { Run } from "effected/commands/Run";
import { bloodProfile } from "#Probes";
import { evidenceOf } from "#Coverage";
import { luaProfile } from "#LuaCoverage";

export { bloodProfile } from "#Probes";
export { luaProfile } from "#LuaCoverage";

// Keep raw counts so a dropped file or smaller denominator requires review.
const planners = [
  { name: "build-volume/src/Plan", hit: 46, found: 46 },
  { name: "macos-desktop/src/Power", hit: 79, found: 79 },
  { name: "xcode/src/Xcode", hit: 87, found: 87 },
  { name: "xdg/src/Guard", hit: 99, found: 100 },
] as const;
const plugins = [
  { name: "apple-sdk/lib/apple_sdk", hit: 308, found: 328 },
  { name: "apple-sdk/lib/atomic_file", hit: 11, found: 15 },
  { name: "apple-sdk/lib/catalog", hit: 198, found: 229 },
  { name: "sparkle/lib/appcast", hit: 154, found: 159 },
  { name: "sparkle/lib/atomic_file", hit: 14, found: 15 },
  { name: "sparkle/lib/sparkle", hit: 526, found: 539 },
  { name: "zed/lib/publish", hit: 21, found: 23 },
  { name: "zed/lib/zed", hit: 62, found: 67 },
  { name: "zeron/lib/publish", hit: 21, found: 23 },
  { name: "zeron/lib/zeron", hit: 75, found: 75 },
  { name: "zoom/lib/publish", hit: 21, found: 23 },
  { name: "zoom/lib/zoom", hit: 98, found: 103 },
] as const;
const floors = [
  ...planners.map(
    ({ name, hit, found }) =>
      ({ suite: "planners", file: `packages/${name}.ts`, metric: "lines", hit, found }) as const,
  ),
  ...plugins.map(
    ({ name, hit, found }) =>
      ({
        suite: "plugins",
        file: `packages/mise-${name}.lua`,
        metric: "lines",
        hit,
        found,
      }) as const,
  ),
  ...["autobrain/src/redact", "json-pointer/src/pointer"].map(
    (name) =>
      ({
        suite: "decisions",
        file: `packages/${name}.blood`,
        metric: "branches",
        hit: 4,
        found: 4,
      }) as const,
  ),
];
// Stable, deterministic native contracts only. Host hardware affects the wider kit.
const nativeFloors = [
  ...(
    [
      { name: "Effects/PowerAssertions", lines: 30 },
      { name: "Rules/EffectAdmission", lines: 6 },
    ] as const
  ).map(
    ({ name, lines }) =>
      ({
        suite: "meerkat",
        file: `packages/meerkat/Sources/MeerkatDaemon/${name}.swift`,
        metric: "lines",
        hit: lines,
        found: lines,
      }) as const,
  ),
  {
    suite: "watchdog",
    file: "packages/meerkat/Sources/meerkat-runtime/src/watchdog.rs",
    metric: "branches",
    hit: 81,
    found: 84,
  },
  {
    suite: "meerkat",
    file: "packages/meerkat/Sources/MeerkatNetworkFilter/CrashGuard.swift",
    metric: "lines",
    hit: 18,
    found: 18,
  },
  {
    suite: "meerkat",
    file: "packages/meerkat/Sources/MeerkatNetworkFilter/FlowLedger.swift",
    metric: "lines",
    hit: 115,
    found: 116,
  },
] as const;
export const regressions = (
  rows: readonly (typeof Observation.Type)[],
  native = false,
): readonly string[] =>
  [...floors, ...(native ? nativeFloors : [])].flatMap(({ suite, file, metric, hit, found }) => {
    const actual = rows.find((row) => row.suite === suite && row.file === file)?.metrics[metric];
    if (actual === undefined || actual === "unavailable") {
      return [`${file} missing ${metric}`];
    }
    return actual.found < found || actual.hit * found < hit * actual.found
      ? [`${file} ${metric} ${actual.hit}/${actual.found} below ${hit}/${found}`]
      : [];
  });

const options = { extendEnv: true, stdin: "ignore" } as const;
const inputs = [
  "workspace.blood",
  "package.lock",
  "bun.lock",
  "bunfig.toml",
  "package.json",
  "packages/*/package.blood",
  "packages/*/src/*.blood",
  "packages/mise-*/*.lua",
  "packages/repository-policy/src/*",
  ...planners.map(({ name }) => `packages/${name.split("/")[0]}/src/*.ts`),
];
type Mode = "standard" | "native" | "rust";
const snapshot = Effect.fn("policy.snapshot")(function* (mode: Mode) {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Run.text(
    ChildProcess.make(
      "git",
      [
        "ls-files",
        "--cached",
        "--others",
        "--exclude-standard",
        "-z",
        "--",
        ...(mode === "rust" ? [...rustInputs, "packages/repository-policy/src/*"] : inputs),
        ...(mode === "native" ? nativeInputs : []),
      ],
      options,
    ),
    { trim: false },
  );
  const hashes = yield* Effect.forEach(
    [
      ...new Set([
        ...paths.split("\0").filter(Boolean),
        ...(mode === "rust" ? generatedInputs : []),
      ]),
    ].toSorted(),
    (file) =>
      Effect.gen(function* () {
        return [file, digest(yield* fs.readFileString(file))];
      }),
  );
  return digest(JSON.stringify(hashes));
});

const bunProfile = Effect.scoped(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped();
    const tests = planners.map(({ name }) => `./packages/${name}.test.ts`);
    yield* Run.text(
      ChildProcess.make(
        "bun",
        ["test", ...tests, "--coverage", "--coverage-reporter=lcov", `--coverage-dir=${dir}`],
        options,
      ),
      { timeout: "2 minutes" },
    );
    return yield* fs.readFileString(`${dir}/lcov.info`);
  }),
);
const lanes = [
  {
    suite: "planners",
    tool: "bun",
    config: "four planner owner suites with LCOV",
    run: bunProfile,
  },
  {
    suite: "plugins",
    tool: "luajit",
    config: "LuaJIT bytecode lines with JIT disabled",
    run: luaProfile,
  },
  {
    suite: "decisions",
    tool: "blood",
    config: "paired assertion probes for selected pure conditions",
    run: bloodProfile,
  },
] as const;
const collect = Effect.fn("policy.collect")(function* (directory: string, mode: Mode) {
  const fs = yield* FileSystem.FileSystem;
  const initial = yield* snapshot(mode);
  const profiles = yield* Effect.forEach(
    mode === "rust" ? rustLanes : [...lanes, ...(mode === "native" ? nativeLanes : [])],
    (lane) =>
      Effect.gen(function* () {
        const { suite, tool, config, run } = lane;
        const version = yield* Run.text(
          ChildProcess.make(
            tool,
            "args" in lane ? lane.args : [tool === "luajit" ? "-v" : "--version"],
            options,
          ),
        );
        const start = yield* Clock.currentTimeMillis;
        const raw = yield* run;
        const durationMs = (yield* Clock.currentTimeMillis) - start;
        const artifact = `${suite}.info`;
        yield* fs.writeFileString(`${directory}/${artifact}`, raw, { flag: "wx" });
        return {
          suite,
          tool,
          version: version.trim(),
          config,
          artifact,
          snapshot: initial,
          durationMs,
        };
      }),
  );
  if (initial !== (yield* snapshot(mode))) {
    yield* new EvidenceError({ message: "Inputs changed during measurement" });
  }
  const manifest = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Profile)))(
    profiles,
  );
  yield* fs.writeFileString(`${directory}/profiles.json`, manifest, { flag: "wx" });
  return yield* evidenceOf(directory);
});
export const measure = Effect.fn("policy.measure")(function* (directory: string, mode: Mode) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory(directory);
  yield* emit(yield* collect(directory, mode));
});
export const gate = Effect.fn("policy.checked")(function* (native: boolean) {
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped();
      const report = yield* collect(directory, native ? "native" : "standard");
      const failures = regressions(report.observations, native);
      if (failures.length > 0) {
        yield* new EvidenceError({ message: failures.join("\n") });
      }
      yield* emit(report);
    }),
  );
});
