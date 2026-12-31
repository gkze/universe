/**
 * Exercise Meerkat's two filter profiles in a private SwiftPM package.
 * Resolve each membership before selecting its native request. Compare the
 * result of each decision with a clean build, never launching the extension.
 * Compare completed test IDs, probe output, interfaces and linked text.
 * Successful runs can emit warnings. Diagnostics are outside this comparison.
 */
import * as Testing from "effected/bun/testing";
import { Console, Effect, FileSystem, Path, Schema } from "effect";
import { completedTests, readSwiftTrace } from "@universe/isomer/testing/SwiftTrace";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import type { SwiftTrace } from "@universe/isomer/testing/SwiftTrace";
import { expect } from "bun:test";

const library = "MeerkatNetworkFilter";
const targets = { TESTS: `${library}Tests`, EXTENSION: `${library}Extension` } as const;
type Profile = keyof typeof targets;
const profiles = ["TESTS", "EXTENSION"] as const;
const tests = `Tests/${targets.TESTS}`;
const sources = `Sources/${library}`;

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* Testing.temporaryDirectory;
  const pkg = (yield* Path.Path).dirname(import.meta.dir);
  const files = ["Package.swift", sources, tests, `Sources/${targets.EXTENSION}`];
  yield* Effect.forEach(files, (name) => fs.copy(`${pkg}/${name}`, `${root}/${name}`));
  const original = yield* fs.readFileString(`${root}/${tests}/CrashGuardTests.swift`);
  return { root, fs, original };
});

type Request = { readonly root: string; readonly profile: Profile; readonly scratch: string };
const swift = ({ root, profile, scratch }: Request, verb: string, ...args: string[]) =>
  ChildProcess.make(
    "swift",
    [
      verb,
      "--package-path",
      root,
      "--scratch-path",
      scratch,
      "-Xbuild-tools-swiftc",
      `-DMEERKAT_FILTER_${profile}`,
      "--disable-automatic-resolution",
      ...args,
    ],
    { extendEnv: true, stdin: "ignore" },
  );

const targetDescription = Schema.Struct({
  name: Schema.String,
  path: Schema.String,
  sources: Schema.NonEmptyArray(Schema.String),
  resources: Schema.optionalKey(Schema.Tuple([])),
  target_dependencies: Schema.optionalKey(Schema.Array(Schema.String)),
});
const description = Schema.Struct({
  dependencies: Schema.Tuple([]),
  targets: Schema.Array(targetDescription),
});

// Only source content and membership vary in this fixture. Refuse to
// extrapolate the comparison to a new target graph or external resources.
const observe = Effect.fn(function* (request: Request) {
  const { root, profile } = request;
  const fs = yield* FileSystem.FileSystem;
  const describe = swift(request, "package", "describe", "--type", "json");
  const plan = yield* Run.json(describe, description);
  expect(plan.targets.map(({ name }) => name).toSorted()).toEqual([library, targets[profile]]);
  const members = plan.targets.flatMap((target) => {
    expect(target.target_dependencies ?? []).toEqual(target.name === library ? [] : [library]);
    return target.sources.map((file) => `${target.path}/${file}`);
  });
  return yield* Effect.forEach(["Package.swift", ...members.toSorted()], (name) =>
    fs
      .readFile(`${root}/${name}`)
      .pipe(Effect.map((data) => [name, Bun.SHA256.hash(data, "hex")] as const)),
  );
});

const marker = "isomerExtraMinute";

const options = (trace: string) => ["--jobs", "2", "--experimental-trace-events-file", trace];

const runTests = Effect.fn(function* (request: Request, trace: string) {
  const events = `${request.scratch}/events.jsonl`;
  const flags = ["--disable-xctest", "--event-stream-output-path", events];
  const stdout = yield* Run.text(swift(request, "test", ...options(trace), ...flags));
  return {
    ids: yield* completedTests(events),
    extraMinute: stdout.includes(marker),
    probe: stdout.match(/isomerProbe=\d+/gu) ?? [],
  };
});

// Validate linked machine code without installing or starting a network filter.
const buildExtension = Effect.fn(function* (request: Request, trace: string) {
  const build = (...args: string[]) => Run.text(swift(request, "build", ...args));
  yield* build(...options(trace), "--product", targets.EXTENSION);
  const bin = yield* build("--show-bin-path");
  const instructions = yield* Run.text(
    ChildProcess.make("otool", ["-X", "-t", `${bin}/${targets.EXTENSION}`]),
  );
  expect(instructions.length).toBeGreaterThan(0);
  return Bun.SHA256.hash(instructions, "hex");
});

const execute = Effect.fn(function* (request: Request) {
  const { profile, scratch } = request;
  const fs = yield* FileSystem.FileSystem;
  const trace = `${yield* Testing.temporaryDirectory}/trace.json`;
  const result =
    profile === "TESTS" ? yield* runTests(request, trace) : yield* buildExtension(request, trace);
  const files = yield* fs.readDirectory(scratch, { recursive: true });
  const interfaces = files.filter((name) => name.endsWith(`/${library}.swiftinterface`));
  expect(interfaces).toHaveLength(1);
  const api = yield* fs.readFileString(`${scratch}/${interfaces[0]}`);
  return { output: { result, api }, jobs: yield* readSwiftTrace(trace) };
});

type Observation = {
  readonly inputs: Effect.Success<ReturnType<typeof observe>>;
  readonly output: Effect.Success<ReturnType<typeof execute>>["output"];
};

type Change = ReturnType<typeof edits>[number];
const check = (output: Observation["output"], prior: Observation | undefined, change: Change) => {
  const { name: label } = change;
  const caller = "expected" in change;
  expect(output.api.includes("isomerProbe"), label).toBe(
    label === "add API" || caller || label === "remove test",
  );
  if (typeof output.result !== "string") {
    expect(
      output.result.ids.some((id) => id.includes("isomerSelectionProbe")),
      label,
    ).toBe(caller);
    expect(output.result.extraMinute, label).toBe(label === "edit test");
    expect(output.result.probe, label).toEqual(caller ? [`isomerProbe=${change.expected}`] : []);
  }
  if ((label === "edit body" || label === "revert body") && prior !== undefined) {
    expect(output.api, label).toBe(prior.output.api);
    expect(output.result, label).not.toEqual(prior.output.result);
  }
};

const report = (
  { result, api }: Observation["output"],
  jobs: SwiftTrace | undefined,
  decision: { profile: Profile; trial: Change["name"]; request: "performed" | "skipped" },
) => {
  const evidence =
    typeof result === "string"
      ? { textSHA256: result }
      : { testEnded: result.ids.length, extraMinute: result.extraMinute, probe: result.probe };
  const interfaceSHA256 = Bun.SHA256.hash(api, "hex");
  return Console.log(JSON.stringify({ ...decision, jobs, ...evidence, interfaceSHA256 }));
};

// Different scratch path lengths can shift addresses in the linked text.
const reference = Effect.fn(function* (request: Request, inputs: Observation["inputs"]) {
  const scratch = yield* Testing.temporaryDirectory;
  expect(scratch).not.toBe(request.scratch);
  expect(scratch.length).toBe(request.scratch.length);
  const clean = yield* execute({ ...request, scratch });
  const { profile } = request;
  const files = inputs.slice(1).map(([file]) => file.slice(file.lastIndexOf("/") + 1));
  if (profile === "TESTS") {
    files.push("test_entry_point.swift");
  }
  expect(clean.jobs).toEqual({
    compiled: files.toSorted(),
    emitted: [library, targets[profile]],
    linked: [`${library}.o (arm64)`, `${targets[profile]} (arm64)`],
  });
  return clean;
}, Effect.scoped);

const compareJobs = (name: Change["name"], clean: SwiftTrace, warm?: SwiftTrace) => {
  if (warm === undefined) {
    return;
  }
  expect(warm.compiled).toEqual(clean.compiled.filter((file) => warm.compiled.includes(file)));
  if (name === "baseline") {
    expect(warm).toEqual(clean);
  } else if (name === "lose extension evidence") {
    expect(warm).toEqual({ compiled: [], emitted: [], linked: [] });
  } else if (name === "edit body" || name === "revert body") {
    expect(warm).toEqual({
      compiled: ["IsomerProbe.swift"],
      emitted: [library],
      linked: clean.linked,
    });
  } else if (name === "edit test" || name === "revert test") {
    expect(warm).toEqual({
      compiled: ["CrashGuardTests.swift"],
      emitted: [targets.TESTS],
      linked: [`${targets.TESTS} (arm64)`],
    });
  }
};

const trial = Effect.fn(function* (
  request: Request,
  prior: Observation | undefined,
  change: Change,
) {
  const inputs = yield* observe(request);
  const reusable = prior !== undefined && JSON.stringify(inputs) === JSON.stringify(prior.inputs);
  expect(!reusable, change.name).toBe(change.required.some((name) => name === request.profile));
  const { output, jobs } = reusable
    ? { output: prior.output, jobs: undefined }
    : yield* execute(request);
  const clean = yield* reference(request, inputs);
  expect(output, change.name).toEqual(clean.output);
  compareJobs(change.name, clean.jobs, jobs);
  check(output, prior, change);
  yield* report(output, jobs, {
    profile: request.profile,
    trial: change.name,
    request: reusable ? "skipped" : "performed",
  });
  return { inputs, output };
});

const edits = (root: string, fs: FileSystem.FileSystem, original: string) => {
  const test = `${root}/${tests}/IsomerSelectionTests.swift`;
  const file = `${root}/${sources}/IsomerProbe.swift`;
  const body = original.replace(
    "for minute in 0..<20 {",
    `for minute in 0..<21 { if minute == 20 { print("${marker}") }`,
  );
  const write = (text: string) => Testing.writeFile(`${root}/${tests}/CrashGuardTests.swift`, text);
  const member = (value: string) =>
    Testing.writeFile(
      file,
      `private func probeValue() -> Int { ${value} }
extension CrashGuard { public static func isomerProbe() -> Int { probeValue() } }
`,
    );
  return [
    { name: "baseline", edit: Effect.void, required: profiles },
    { name: "unchanged", edit: Effect.void, required: [] },
    { name: "lose extension evidence", edit: Effect.void, required: ["EXTENSION"] },
    {
      name: "excluded source",
      edit: Testing.writeFile(`${root}/Sources/MeerkatKit/Excluded.swift`, '#error("excluded")\n'),
      required: [],
    },
    { name: "edit test", edit: write(body), required: ["TESTS"] },
    { name: "revert test", edit: write(original), required: ["TESTS"] },
    { name: "add API", edit: member("1"), required: profiles },
    {
      name: "add test",
      edit: Testing.writeFile(
        test,
        `import MeerkatNetworkFilter
import Testing
@Test func isomerSelectionProbe() {
    #expect(CrashGuard.limit > 0)
    print("isomerProbe=\\(CrashGuard.isomerProbe())")
}
`,
      ),
      required: ["TESTS"],
      expected: "1",
    },
    { name: "edit body", edit: member("2"), required: profiles, expected: "2" },
    { name: "revert body", edit: member("1"), required: profiles, expected: "1" },
    { name: "remove test", edit: fs.remove(test), required: ["TESTS"] },
    { name: "remove API", edit: fs.remove(file), required: profiles },
  ] as const;
};

Testing.effect("SwiftPM selects Meerkat filter tests and extension independently", () =>
  Effect.gen(function* () {
    const { root, fs, original } = yield* fixture;
    const warm = {
      TESTS: yield* Testing.temporaryDirectory,
      EXTENSION: yield* Testing.temporaryDirectory,
    };
    const scratch: Partial<Record<Profile, Observation>> = {};
    for (const change of edits(root, fs, original)) {
      yield* change.edit;
      if (change.name === "lose extension evidence") {
        delete scratch.EXTENSION;
      }
      for (const profile of profiles) {
        const request = { root, profile, scratch: warm[profile] };
        scratch[profile] = yield* trial(request, scratch[profile], change);
      }
    }
  }),
);
