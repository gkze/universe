/**
 * Check SwiftPM's link to an external static archive after restoration.
 * Client delivers each archive through a materialization goal. SwiftTrace
 * reports the driver's jobs. Compare the Swift caller with fresh links.
 */
import * as Testing from "effected/bun/testing";
import { Console, Effect, FileSystem, Option } from "effect";
import { Files, materialize } from "#Goals";
import { plan, realize } from "#Requests";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import type { SwiftTrace } from "#SwiftTrace";
import { evaluate } from "#Client";
import { expect } from "bun:test";
import { readSwiftTrace } from "#SwiftTrace";

const manifest = `// swift-tools-version: 6.0
import Foundation
import PackageDescription

guard let directory = ProcessInfo.processInfo.environment["PROBE_ARCHIVE"] else {
    fatalError("Missing archive directory")
}
let package = Package(name: "Probe", targets: [
    .target(name: "Interface", linkerSettings: [
        .unsafeFlags(["-L", directory, "-lReply"])
    ]),
    .executableTarget(name: "Probe", dependencies: ["Interface"])
])
`;
const stamp = new Date("2021-01-01T00:00:00Z");
const archive = "libReply.a";
const digest = (bytes: Uint8Array) => Bun.SHA256.hash(bytes, "hex");

const produce = Effect.fn(function* (answer: string) {
  const fs = yield* FileSystem.FileSystem;
  const cwd = yield* Testing.temporaryDirectory;
  const run = (tool: string, ...args: string[]) =>
    Run.text(ChildProcess.make(tool, args, { cwd, extendEnv: true, stdin: "ignore" }));
  yield* Testing.writeFile(`${cwd}/reply.c`, `int reply(void) { return ${answer}; }\n`);
  yield* run("clang", "-c", "reply.c", "-o", "reply.o");
  yield* run("ar", "rcs", archive, "reply.o");
  const bytes = yield* fs.readFile(`${cwd}/${archive}`);
  const key = digest(bytes);
  return { answer, bytes, key };
});

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.realPath(yield* Testing.temporaryDirectory);
  yield* fs.makeDirectory(`${root}/state`, { mode: 0o700 });
  const write = (name: string, content: string) => Testing.writeFile(`${root}/${name}`, content);
  yield* Effect.all([
    write("Package.swift", manifest),
    write("Sources/Interface/include/reply.h", "int reply(void);\n"),
    write("Sources/Interface/interface.c", '#include "reply.h"\n'),
    write("Sources/Probe/main.swift", "import Interface\nprint(reply())\n"),
  ]);

  const install = Effect.fn(function* (directory: string, bytes: Uint8Array) {
    const file = `${directory}/${archive}`;
    yield* fs.makeDirectory(directory, { recursive: true });
    yield* fs.writeFile(file, bytes);
    yield* fs.utimes(file, stamp, stamp);
    expect((yield* fs.stat(file)).mtime).toEqual(Option.some(stamp));
    expect(yield* fs.readFile(file)).toEqual(bytes);
  });

  const build = Effect.fn(function* (library: string, scratch: string) {
    const trace = `${yield* Testing.temporaryDirectory}/trace.json`;
    const run = (...args: string[]) =>
      Run.text(
        ChildProcess.make("swift", ["build", "--scratch-path", scratch, ...args], {
          cwd: root,
          env: { PROBE_ARCHIVE: library },
          extendEnv: true,
          stdin: "ignore",
        }),
      );
    yield* run("--product", "Probe", "--jobs", "2", "--experimental-trace-events-file", trace);
    const bin = yield* run("--show-bin-path");
    const output = yield* Run.text(ChildProcess.make(`${bin}/Probe`, [], { stdin: "ignore" }));
    const jobs = yield* readSwiftTrace(trace);
    return { output, jobs };
  });
  return { root, install, build };
});

type Probe = Effect.Success<typeof fixture>;
const changes = Effect.gen(function* () {
  const first = yield* produce("1");
  const second = yield* produce("2");
  expect(first.bytes.length).toBe(second.bytes.length);
  expect(first.key).not.toBe(second.key);
  return [
    { name: "initial", value: first, link: true },
    { name: "repeat", value: first, link: false },
    { name: "edit", value: second, link: true },
    { name: "revert", value: first, link: true },
  ] as const;
});

type Trial = Effect.Success<typeof changes>[number];
const links = (jobs: SwiftTrace) => jobs.linked.filter((job) => job.startsWith("Probe ("));

const deliver = Effect.fn(function* (root: string, { name, value }: Trial) {
  const file = Files.tree({ [archive]: Files.source(archive) });
  const goal = plan(materialize(file, "lib"), { execution: "MacOSARM64", target: "MacOSARM64" });
  const receipt = yield* evaluate(
    realize(goal, { sources: `${root}/fixed`, state: `${root}/state` }),
  );
  expect(receipt.reused).toBe(name === "repeat" || name === "revert");
  const fs = yield* FileSystem.FileSystem;
  expect(yield* fs.readFile(`${receipt.destination}/${archive}`)).toEqual(value.bytes);
  return receipt;
});

const compare = Effect.fn(function* (
  { root, build }: Probe,
  { name, value, link }: Trial,
  directory: string,
) {
  const clean = yield* build(`${root}/fixed`, yield* Testing.temporaryDirectory);
  expect(clean.output).toBe(value.answer);
  // The fixed-path control may be stale. Record what this driver did
  // without requiring future toolchains to reproduce that failure.
  const control = yield* build(`${root}/fixed`, `${root}/control`);
  if (name === "initial" || name === "repeat") {
    expect(control.output).toBe(clean.output);
  }
  const selected = yield* build(directory, `${root}/selected`);
  yield* Console.log(JSON.stringify({ name, key: value.key, clean, control, selected }));
  expect(links(clean.jobs)).toHaveLength(1);
  expect({
    output: selected.output,
    links: links(selected.jobs).length,
    compiled: selected.jobs.compiled,
  }).toEqual({
    output: clean.output,
    links: link ? 1 : 0,
    compiled: name === "initial" ? ["main.swift"] : [],
  });
});

Testing.effect("verified archive paths invalidate the link without recompiling the caller", () =>
  Effect.gen(function* () {
    const probe = yield* fixture;
    const [initial, repeat, edit, revert] = yield* Effect.forEach(
      yield* changes,
      Effect.fn(function* (trial: Trial) {
        if (trial.link) {
          yield* probe.install(`${probe.root}/fixed`, trial.value.bytes);
        }
        const receipt = yield* deliver(probe.root, trial);
        yield* Console.log(JSON.stringify({ name: trial.name, receipt }));
        yield* compare(probe, trial, receipt.destination);
        return receipt;
      }),
    );
    expect(repeat).toEqual({ ...initial, reused: true });
    expect(edit?.destination).not.toBe(initial.destination);
    expect(revert).toEqual(repeat);
  }),
);
