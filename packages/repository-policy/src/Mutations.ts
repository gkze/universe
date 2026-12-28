import { Clock, Effect, FileSystem, Path } from "effect";
import { EvidenceError, MutationFailure, digest, emit } from "#Evidence";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";

const volume = "repairs exactly the missing mounted properties under every optional policy";
const setup = "orders exactly the missing actions across all probe outcomes";
// Replace each independent decision with both constants. The same property
// must exercise both states, or a constant survives.
const decisions = [
  [
    "build-volume",
    "Plan",
    volume,
    [
      "!flags.ownedByUser",
      "spec.disableFseventsLog && !flags.fseventsNoLogPresent",
      "!flags.spotlightDisabled",
      "!flags.metadataNeverIndexPresent",
      "!flags.timeMachineExcluded",
      "spec.hidden && !flags.hidden",
    ],
  ],
  ["xcode", "Xcode", setup, ["dir === developerDir", 'platforms.has("iOS")']],
  ["xdg", "Guard", "names the entry a target is, or is inside", ["target.startsWith(prefix)"]],
  ["xdg", "Guard", "collects the names of every var with the prefix", ["name.startsWith(prefix)"]],
  [
    "xdg",
    "Guard",
    "distinguishes declarations from visible and hidden strays",
    ["!guard.hiddenOnly", 'name.startsWith(".")', "!declared.has(name)"],
  ],
  [
    "macos-desktop",
    "Power",
    "only changes present power sources and converges after applying the plan",
    ["now[key] === value", "diff.length > 0"],
  ],
  [
    "macos-desktop",
    "Power",
    "parses Battery Power and AC Power sections",
    ['trimmed.endsWith(":")'],
  ],
] as const;
const generated = decisions.flatMap(([unit, module, witness, expressions]) =>
  expressions.flatMap((before) =>
    ["true", "false"].map(
      (after) => [`${module}-${before}-${after}`, unit, module, before, after, witness] as const,
    ),
  ),
);
const controls = [
  ...generated,
  ["volume-owner", "build-volume", "Plan", "!flags.ownedByUser", "flags.ownedByUser", volume],
  [
    "volume-events",
    "build-volume",
    "Plan",
    "spec.disableFseventsLog && !flags.fseventsNoLogPresent",
    "!flags.fseventsNoLogPresent",
    volume,
  ],
  ["developer-path", "xcode", "Xcode", "dir === developerDir", "dir !== developerDir", setup],
  ["simulator", "xcode", "Xcode", 'platforms.has("iOS")', 'platforms.has("tvOS")', setup],
  [
    "sibling-prefix",
    "xdg",
    "Guard",
    "target.startsWith(prefix)",
    "target.startsWith(base)",
    "ignores a directory that only shares the prefix",
  ],
  [
    "power-convergence",
    "macos-desktop",
    "Power",
    "now[key] === value",
    "now[key] !== value",
    "emits only the keys that differ",
  ],
] as const;

const parts = 2;
const last = -1;
export const mutate = (source: string, before: string, after: string): string | undefined =>
  before.length > 0 && before !== after && source.split(before).length === parts
    ? source.replace(before, () => after)
    : undefined;

export const classify = (
  witness: string,
  exit: number,
  log: string,
): "killed" | "invalid" | "survived" => {
  const lines = log.split("\n");
  const matched = (status: string) =>
    lines.some(
      (line) =>
        line.startsWith(`(${status}) `) &&
        line
          .replace(/ \[[^\]]+\]$/u, "")
          .split(" > ")
          .at(last)
          ?.replace(/^\(\w+\) /u, "") === witness,
    );
  if (exit === 0 && matched("pass") && /^\s*1 pass$/mu.test(log) && /^\s*0 fail$/mu.test(log)) {
    return "survived";
  }
  if (
    exit === 1 &&
    matched("fail") &&
    /^\s*1 fail$/mu.test(log) &&
    /^error: expect\(/mu.test(log) &&
    !/unhandled|error between tests/iu.test(log)
  ) {
    return "killed";
  }
  return "invalid";
};

type Verdict = "killed" | "survived" | "timeout" | "invalid";
export const exercise = Effect.fn("policy.exercise")(function* <Requirements>(
  file: string,
  { before, after }: { readonly before: string; readonly after: string },
  run: Effect.Effect<Verdict, never, Requirements>,
) {
  const fs = yield* FileSystem.FileSystem;
  const changed = mutate(yield* fs.readFileString(file), before, after);
  if (changed === undefined) {
    return "invalid" as const;
  }
  const baseline = yield* run;
  if (baseline !== "survived") {
    return baseline === "timeout" ? ("timeout" as const) : ("untested" as const);
  }
  // Replace the disposable copy even if the source was a link.
  yield* fs.remove(file);
  yield* fs.writeFileString(file, changed, { flag: "wx" });
  return yield* run;
});
const trial = (cwd: string, test: string, witness: string) =>
  Run.collect(
    ChildProcess.make("bun", ["--no-install", "test", test, "-t", witness], {
      cwd,
      extendEnv: true,
      stdin: "ignore",
      env: { NO_COLOR: "1" },
    }),
    { timeout: "15 seconds" },
  ).pipe(
    Effect.map(({ exitCode, stderr, stdout }) =>
      classify(witness, exitCode, `${stderr}\n${stdout}`),
    ),
    Effect.catch((error) =>
      Effect.succeed(error.kind === "timeout" ? ("timeout" as const) : ("invalid" as const)),
    ),
  );

const isolate = Effect.fn("policy.isolate")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const cwd = yield* fs.makeTempDirectoryScoped();
  yield* fs.copy(`${root}/src`, `${cwd}/src`);
  yield* fs.copyFile(`${root}/package.json`, `${cwd}/package.json`);
  yield* fs.symlink(path.resolve(root, "node_modules"), `${cwd}/node_modules`);
  if ((yield* fs.realPath(`${cwd}/src`)) !== `${yield* fs.realPath(cwd)}/src`) {
    yield* new EvidenceError({ message: "Expected an isolated source directory" });
  }
  return cwd;
});
const runControl = Effect.fn("policy.control")(function* ([
  id,
  unit,
  module,
  before,
  after,
  witness,
]: (typeof controls)[number]) {
  const fs = yield* FileSystem.FileSystem;
  const began = yield* Clock.currentTimeMillis;
  const root = `packages/${unit}`;
  const cwd = yield* isolate(root);
  const file = `src/${module}.ts`;
  const test = `./src/${module}.test.ts`;
  const source = yield* fs.readFileString(`${cwd}/${file}`);
  const outcome = yield* exercise(`${cwd}/${file}`, { before, after }, trial(cwd, test, witness));
  const input = digest(
    JSON.stringify([source, yield* fs.readFileString(`${cwd}/${test}`), before, after, witness]),
  );
  return {
    input,
    result: {
      id,
      subject: {
        kind: "bun-package",
        project: `${root}/package.json`,
        name: `@universe/${unit}`,
      },
      file: `${root}/${file}`,
      witness,
      outcome,
      durationMs: (yield* Clock.currentTimeMillis) - began,
    },
  };
});
export const mutations = Effect.fn("policy.mutations")(function* () {
  const start = yield* Clock.currentTimeMillis;
  const runs = yield* Effect.forEach(controls, (control) => Effect.scoped(runControl(control)));
  const snapshots = runs.map(({ input }) => input);
  const results = runs.map(({ result }) => result);
  yield* emit({
    kind: "mutation",
    suite: "policy-controls",
    tool: "bun",
    version: Bun.version,
    config: "isolated named test, 15s per trial",
    snapshot: digest(JSON.stringify(snapshots)),
    durationMs: (yield* Clock.currentTimeMillis) - start,
    results,
  });
  if (results.some(({ outcome }) => outcome !== "killed")) {
    yield* new MutationFailure({
      message: "Mutation controls did not all fail their named assertions",
    });
  }
});
