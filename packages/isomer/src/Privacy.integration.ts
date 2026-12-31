/**
 * Qualify SwiftPM's sharing of TCCAuditCore and the pinned ArgumentParser.
 * Both consumers use one scratch directory per arm. A probe in a private
 * source copy makes a stale link visible in help and the fake-pane suite.
 * Only request help and run PendingSelectionTests, never a privacy command.
 */
import * as Testing from "effected/bun/testing";
import { Config, Console, Effect, FileSystem, Path, Schema } from "effect";
import { completedTests, readSwiftTrace } from "#SwiftTrace";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import type { SwiftTrace } from "#SwiftTrace";
import { expect } from "bun:test";

const dependency = "swift-argument-parser";
const changed = 2;
const pin = Schema.Struct({
  identity: Schema.Literal(dependency),
  state: Schema.Struct({ revision: Schema.NonEmptyString }),
});
const lock = Schema.Struct({ pins: Schema.Tuple([pin]) });
const offline = {
  GIT_ALLOW_PROTOCOL: "file",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
};

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const cache = yield* Config.schema(Schema.NonEmptyString, "ISOMER_SWIFT_CACHE");
  expect(path.isAbsolute(cache)).toBeTrue();
  const root = yield* Testing.temporaryDirectory;
  const pkg = path.resolve(import.meta.dir, "../../macos-tcc");
  yield* Effect.forEach(["Package.swift", "Package.resolved", "src", "tests"], (file) =>
    fs.copy(`${pkg}/${file}`, `${root}/${file}`),
  );
  const original = yield* fs.readFileString(`${root}/Package.resolved`);
  const { pins } = yield* Schema.decodeEffect(Schema.fromJsonString(lock))(original);
  return { root, cache, original, revision: pins[0].state.revision };
});
type Fixture = Effect.Success<typeof fixture>;

const checkPin = Effect.fn(function* ({ root, original, revision }: Fixture, scratch: string) {
  const fs = yield* FileSystem.FileSystem;
  const checkout = `${scratch}/checkouts/${dependency}`;
  const head = yield* Run.text(
    ChildProcess.make("git", ["-C", checkout, "rev-parse", "HEAD"], {
      env: offline,
      extendEnv: true,
      stdin: "ignore",
    }),
  );
  expect(head).toBe(revision);
  expect(yield* fs.readFileString(`${root}/Package.resolved`)).toBe(original);
});

const edits = Effect.fn(function* ({ root }: Fixture) {
  const fs = yield* FileSystem.FileSystem;
  const main = `${root}/src/tcctool/TCCToolMain.swift`;
  const entry = yield* fs.readFileString(main);
  const abstract = '"Audit and clean macOS TCC privacy permissions via System Settings."';
  expect(entry.split(abstract).length - 1).toBe(1);
  yield* fs.writeFileString(
    main,
    `import TCCAuditCore\n${entry.replace(abstract, "isomerProbe()")}`,
  );
  const core = (value: number) =>
    Testing.writeFile(
      `${root}/src/TCCAuditCore/IsomerProbe.swift`,
      `public func isomerProbe() -> String { "isomerCore=${value}" }\n`,
    );
  const test = (value: number) =>
    Testing.writeFile(
      `${root}/tests/TCCAuditTests/IsomerTest.swift`,
      `import TCCAuditCore
import Testing
extension PendingSelectionTests {
    @Test func isomerSelection() {
        print("\\(isomerProbe()) isomerTest=${value}")
    }
}
`,
    );
  return [
    { name: "baseline", edit: Effect.all([core(1), test(1)]), library: 1, suite: 1 },
    { name: "unchanged", edit: Effect.void, library: 1, suite: 1 },
    { name: "test edit", edit: test(changed), library: 1, suite: changed },
    { name: "test revert", edit: test(1), library: 1, suite: 1 },
    { name: "core edit", edit: core(changed), library: changed, suite: 1 },
    { name: "core revert", edit: core(1), library: 1, suite: 1 },
  ] as const;
});

// Qualify the second request against the known contents of these two
// flat source directories. Core and dependency batches must not reappear.
const suiteSources = Effect.fn(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const files = yield* Effect.forEach(["src/tcctool", "tests/TCCAuditTests"], (dir) =>
    fs.readDirectory(`${root}/${dir}`),
  );
  return [...files.flat(), "test_entry_point.swift"]
    .filter((file) => file.endsWith(".swift"))
    .toSorted();
});

const run = Effect.fn(function* (source: Fixture, scratch: string) {
  const traces = yield* Testing.temporaryDirectory;
  const swift = (verb: string, ...args: string[]) =>
    Run.text(
      ChildProcess.make(
        "swift",
        [
          verb,
          "--package-path",
          source.root,
          "--scratch-path",
          scratch,
          "--cache-path",
          source.cache,
          "--disable-automatic-resolution",
          "--jobs",
          "2",
          ...args,
        ],
        { env: offline, extendEnv: true, stdin: "ignore" },
      ),
    );
  const trace = (name: string) => ["--experimental-trace-events-file", `${traces}/${name}.json`];
  yield* swift("build", "--product", "tcctool", ...trace("cli"));
  const bin = yield* swift("build", "--show-bin-path");
  const help = yield* Run.text(
    ChildProcess.make(`${bin}/tcctool`, ["--help"], { stdin: "ignore" }),
  );
  const events = `${traces}/events.jsonl`;
  const stdout = yield* swift(
    "test",
    "--disable-xctest",
    "--filter",
    "PendingSelectionTests",
    "--event-stream-output-path",
    events,
    ...trace("suite"),
  );
  yield* checkPin(source, scratch);
  return {
    output: {
      help,
      ids: yield* completedTests(events),
      markers: stdout.match(/isomerCore=\d+ isomerTest=\d+/gu) ?? [],
    },
    sources: yield* suiteSources(source.root),
    cli: yield* readSwiftTrace(`${traces}/cli.json`),
    suite: yield* readSwiftTrace(`${traces}/suite.json`),
  };
});
type Result = Effect.Success<ReturnType<typeof run>>;
type Trial = Effect.Success<ReturnType<typeof edits>>[number];

// Core and dependency jobs can be batched. Track their module emissions
// separately from the testable executable SwiftPM builds for the suite.
const checkCold = ({ cli, suite, sources }: Result) => {
  expect(cli.emitted).toEqual([
    "ArgumentParser",
    "ArgumentParserToolInfo",
    "TCCAuditCore",
    "tcctool",
  ]);
  expect(cli.linked).toContain("tcctool (arm64)");
  expect(suite.emitted).toEqual(["TCCAuditTests", "tcctool"]);
  expect(suite.linked).toHaveLength(suite.emitted.length);
  expect(suite.linked[0]).toBe("TCCAuditTests (arm64)");
  expect(suite.linked[1]).toMatch(/^tcctool-[A-F0-9]+-testable\.o \(arm64\)$/u);
  expect(suite.compiled.flatMap((batch) => batch.split(", ")).toSorted()).toEqual(sources);
};

const noWork = { compiled: [], emitted: [], linked: [] };
const checkWarm = (name: Exclude<Trial["name"], "baseline">, { cli, suite }: Result) => {
  if (name === "unchanged") {
    expect(cli).toEqual(noWork);
    expect(suite).toEqual(noWork);
  } else if (name === "test edit" || name === "test revert") {
    expect(cli).toEqual(noWork);
    expect(suite).toEqual({
      compiled: ["IsomerTest.swift"],
      emitted: ["TCCAuditTests"],
      linked: ["TCCAuditTests (arm64)"],
    });
  } else {
    expect(cli.compiled).toEqual(["IsomerProbe.swift"]);
    expect(cli.emitted).toEqual(["TCCAuditCore"]);
    expect(cli.linked).toContain("tcctool (arm64)");
    expect(suite).toEqual({ ...noWork, linked: ["TCCAuditTests (arm64)"] });
  }
};

const check = (trial: Trial, actual: Result, clean: Result) => {
  const { output } = actual;
  expect(output, trial.name).toEqual(clean.output);
  expect(output.help).toContain(`OVERVIEW: isomerCore=${trial.library}\n`);
  expect(output.markers).toEqual([`isomerCore=${trial.library} isomerTest=${trial.suite}`]);
  expect(output.ids.some((id) => id.includes("/refreshedRows()/"))).toBeTrue();
  expect(output.ids.some((id) => id.includes("/isomerSelection()/"))).toBeTrue();
  checkCold(clean);
  if (trial.name === "baseline") {
    checkCold(actual);
  } else {
    checkWarm(trial.name, actual);
  }
};

const summary = ({ compiled, emitted, linked }: SwiftTrace) => ({
  compilationEvents: compiled.length,
  emitted,
  linked,
});

Testing.effect("SwiftPM shares the pinned dependency and TCC core between help and tests", () =>
  Effect.gen(function* () {
    const source = yield* fixture;
    const scratch = yield* Testing.temporaryDirectory;
    for (const trial of yield* edits(source)) {
      yield* trial.edit;
      const actual = yield* run(source, scratch);
      const clean = yield* Effect.scoped(
        Effect.flatMap(Testing.temporaryDirectory, (fresh) => run(source, fresh)),
      );
      yield* Console.log(
        JSON.stringify({
          trial: trial.name,
          revision: source.revision,
          markers: actual.output.markers,
          cli: summary(actual.cli),
          suite: summary(actual.suite),
          cleanCLI: summary(clean.cli),
          cleanSuite: summary(clean.suite),
        }),
      );
      check(trial, actual, clean);
    }
  }),
);
