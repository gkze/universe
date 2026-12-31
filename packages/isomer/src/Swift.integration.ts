/**
 * Qualify the native evidence available to a future Swift executable adapter.
 * SwiftPM owns membership and the driver owns scheduling. Compare their
 * observations with a clean executable before trusting any narrower boundary.
 */
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Schema } from "effect";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { expect } from "bun:test";

const manifest = `// swift-tools-version: 6.0
import PackageDescription
let package = Package(
    name: "Probe",
    products: [.executable(name: "Probe", targets: ["Probe"])],
    targets: [
        .target(name: "Values", exclude: ["Ignored.swift"]),
        .executableTarget(name: "Probe", dependencies: ["Values"]),
    ]
)
`;

const targetDescription = Schema.Struct({
  name: Schema.String,
  product_memberships: Schema.Array(Schema.String),
  sources: Schema.Array(Schema.String),
});
const description = Schema.Struct({ targets: Schema.Array(targetDescription) });
const value = "Values/Value.swift";
const main = "Probe/main.swift";
const base = "Values/Base.swift";
const ignored = "Values/Ignored.swift";
const overload = "Values/Zero.swift";
const initialMembers = [main, base, value];
const extended = [...initialMembers, overload];

// Only the fixture's unbatched primary files have a one-to-one mapping.
// Count each frontend report, including duplicates or unexpected sources.
const compiled = (reports: readonly string[]) =>
  reports
    .flatMap((report) => {
      const primary = /-swift-frontend-(?<module>\w+)-(?<file>.+\.swift)-/u.exec(report)?.groups;
      return primary === undefined ? [] : [`${primary["module"]}/${primary["file"]}`];
    })
    .toSorted();

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* Testing.temporaryDirectory;
  const source = (file: string, text: string) => Testing.writeFile(`${root}/Sources/${file}`, text);
  yield* Effect.all([
    Testing.writeFile(`${root}/Package.swift`, manifest),
    source(main, "import Values\nprint(value())\n"),
    source(base, "func base() -> Int { 0 }\n"),
    source(ignored, '#error("excluded")\n'),
  ]);
  const swift = (verb: string, ...args: readonly string[]) =>
    ChildProcess.make("swift", [verb, "--package-path", root, ...args], {
      extendEnv: true,
      stdin: "ignore",
    });
  const members = Run.json(swift("package", "describe", "--type", "json"), description).pipe(
    Effect.map(({ targets }) =>
      targets
        .filter((target) => target.product_memberships.includes("Probe"))
        .flatMap((target) => target.sources.map((file) => `${target.name}/${file}`))
        .toSorted(),
    ),
  );
  const build = Effect.fn(function* (scratch: string) {
    const stats = `${scratch}/stats`;
    yield* fs.makeDirectory(stats, { recursive: true });
    const args = ["--scratch-path", scratch];
    const flags = ["-disable-batch-mode", "-stats-output-dir", stats].flatMap((flag) => [
      "-Xswiftc",
      flag,
    ]);
    yield* Run.text(swift("build", ...args, "--product", "Probe", "--jobs", "1", ...flags));
    const bin = yield* Run.text(swift("build", ...args, "--show-bin-path"));
    const output = yield* Run.text(ChildProcess.make(`${bin}/Probe`, [], { stdin: "ignore" }));
    const reports = yield* fs.readDirectory(stats);
    yield* fs.remove(stats, { recursive: true });
    return { output, reports, work: compiled(reports) };
  });
  return { fs, source, members, build, root };
});

const check = Effect.fn(function* (
  { members, build, root }: Effect.Success<typeof fixture>,
  expected: string,
  inputs: string[] = initialMembers,
) {
  expect(yield* members).toEqual(inputs);
  const actual = yield* build(`${root}/warm`);
  const clean = yield* build(yield* Testing.temporaryDirectory);
  expect(clean.output).toBe(expected);
  expect(actual.output).toBe(clean.output);
  expect(clean.work, clean.reports.join("\n")).toEqual(inputs);
  // Reject duplicate, excluded, removed, or otherwise unaccounted-for jobs.
  expect(actual.work, actual.reports.join("\n")).toEqual(
    inputs.filter((member) => actual.work.includes(member)),
  );
  return actual.work;
});

// An added overload changes dispatch without a manifest or caller edit.
// Membership changes may cause the driver to widen the library rebuild.
const changeMembership = Effect.fn(function* (probe: Effect.Success<typeof fixture>) {
  yield* probe.source(overload, "public func value() -> Int { 99 }\n");
  const added = yield* check(probe, "99", extended);
  expect(added).toContain(main);
  expect(added).toContain(overload);
  yield* probe.fs.remove(`${probe.root}/Sources/${overload}`);
  expect(yield* check(probe, "1")).toContain(main);
});

Testing.effect("SwiftPM membership and driver work agree with clean Probe executions", () =>
  Effect.gen(function* () {
    const probe = yield* fixture;
    const write = (body: string, offset: string) =>
      probe.source(
        value,
        `public func value(_ offset: Int = ${offset}) -> Int { base() + ${body} + offset }\n`,
      );
    const initial = write("1", "0");
    const edits = [
      { edit: initial, expected: "1", work: initialMembers },
      { edit: Effect.void, expected: "1", work: [] },
      {
        edit: probe.source(ignored, '#error("still excluded")\n'),
        expected: "1",
        work: [],
      },
      { edit: write("20", "0"), expected: "20", work: [value] },
      // The caller emits the default argument. Reusing main.o here
      // would link successfully and print the old value.
      { edit: write("20", "3"), expected: "23", work: [main, value] },
      { edit: initial, expected: "1", work: [main, value] },
    ];
    for (const { edit, expected, work } of edits) {
      yield* edit;
      expect(yield* check(probe, expected)).toEqual(work);
    }
    yield* changeMembership(probe);
  }),
);
