import { Clock, Effect, FileSystem } from "effect";
import { MutationFailure, digest, emit } from "#Evidence";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { exercise } from "#Mutations";

const root = "packages/meerkat";
const admission = "Rules/EffectAdmission";
const power = "Effects/PowerAssertions";
const crash = "CrashGuard";
const changes = [
  [
    admission,
    "aRetiredOwnerSkipsTheHostLookup",
    "guard await current() else { return .retired }\n        let live",
    "let live",
  ],
  [
    admission,
    "changesDuringHostLookup",
    "guard await current() else { return .retired }\n        return live",
    "return live",
  ],
  ...["true", "false"].map(
    (value) =>
      [admission, "changesDuringHostLookup", "return live ?", `return ${value} ?`] as const,
  ),
  [
    power,
    "replacementReleasesThePreviousAssertionExactlyOnce",
    "return entries?.updateValue(release, forKey: id)",
    "entries?[id] = release; return nil",
  ],
  [
    power,
    "lateOperationsCannotAffectANewerRun",
    "guard entries != nil else { return release }",
    "guard entries != nil else { return nil }",
  ],
  [crash, "crashesFromTheFutureAreDropped", " || $0 > now", ""],
  ...["Self.limit", "Self.window"].map(
    (limit) =>
      [crash, "repeatedCrashesRefuseUntilTheWindowPasses", `>= ${limit}`, `> ${limit}`] as const,
  ),
] as const;

export const swiftVerdict = (
  witness: string,
  test: string,
  { exit, log }: { readonly exit: number; readonly log: string },
): "invalid" | "survived" | "killed" => {
  if (
    !log.includes(`Test ${witness}() started`) ||
    !log.includes("Test run with 1 test in 1 suite")
  ) {
    return "invalid";
  }
  if (exit === 0 && log.includes(`Test ${witness}() passed`)) {
    return "survived";
  }
  return exit === 1 &&
    log.includes(`Test ${witness}() recorded an issue at ${test}:`) &&
    log.includes(`Test ${witness}() failed`) &&
    (log.includes("Expectation failed:") || log.includes("A retired rule reached the host"))
    ? "killed"
    : "invalid";
};

const attempt = (cwd: string, witness: string, test: string) =>
  Run.collect(
    ChildProcess.make("swift", ["test", "-j", "3", "--filter", witness], {
      cwd,
      extendEnv: true,
      stdin: "ignore",
      env: { NO_COLOR: "1" },
    }),
    { timeout: "2 minutes" },
  ).pipe(
    Effect.map(({ exitCode, stdout, stderr }) =>
      swiftVerdict(witness, test, { exit: exitCode, log: `${stdout}\n${stderr}` }),
    ),
    Effect.catch((error) =>
      Effect.succeed(error.kind === "timeout" ? ("timeout" as const) : ("invalid" as const)),
    ),
  );

const last = -1;
const prepare = Effect.fn("policy.swiftTarget")(function* (
  module: string,
  test: string,
  body: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const cwd = yield* fs.makeTempDirectoryScoped();
  const checks = yield* fs.readFileString(`${root}/Tests/${module}Tests/${test}`);
  const manifest = `// swift-tools-version: 6.4
import PackageDescription
let package = Package(name: "Control", platforms: [.macOS(.v27)], targets: [
  .target(name: "${module}", path: "Source"),
  .testTarget(name: "ControlTests", dependencies: ["${module}"], path: "Checks")
])
`;
  yield* Effect.forEach(["Source", "Checks"], (name) => fs.makeDirectory(`${cwd}/${name}`));
  yield* fs.writeFileString(`${cwd}/Package.swift`, manifest);
  yield* fs.writeFileString(`${cwd}/Checks/${test}`, checks);
  const target = `${cwd}/Source/Subject.swift`;
  yield* fs.writeFileString(target, body);
  return { manifest, checks, target, cwd };
});
const run = Effect.fn("policy.swiftControl")(function* ([
  source,
  witness,
  before,
  after,
]: (typeof changes)[number]) {
  const fs = yield* FileSystem.FileSystem;
  const began = yield* Clock.currentTimeMillis;
  const module = source === crash ? "MeerkatNetworkFilter" : "MeerkatDaemon";
  const file = `${root}/Sources/${module}/${source}.swift`;
  const test = `${source.split("/").at(last)}Tests.swift`;
  const body = yield* fs.readFileString(file);
  const { manifest, checks, target, cwd } = yield* prepare(module, test, body);
  const outcome = yield* exercise(target, { before, after }, attempt(cwd, witness, test));
  const id = digest(JSON.stringify([file, before, after]));
  return {
    input: digest(JSON.stringify([manifest, id, body, checks])),
    result: {
      id,
      file,
      witness,
      outcome,
      durationMs: (yield* Clock.currentTimeMillis) - began,
      subject: { kind: "swift-target", project: `${root}/Package.swift`, name: module },
    },
  };
});

export const swiftMutations = Effect.fn("policy.swiftMutations")(function* () {
  const began = yield* Clock.currentTimeMillis;
  const version = yield* Run.text(
    ChildProcess.make("swift", ["--version"], { extendEnv: true, stdin: "ignore" }),
  );
  const runs = yield* Effect.forEach(changes, (change) => Effect.scoped(run(change)));
  const results = runs.map(({ result }) => result);
  const snapshots = runs.map(({ input }) => input);
  yield* emit({
    kind: "mutation",
    suite: "meerkat-controls",
    tool: "swift",
    version: version.trim(),
    config: "one isolated named test per control, 2 minutes per trial",
    snapshot: digest(JSON.stringify(snapshots)),
    results,
    durationMs: (yield* Clock.currentTimeMillis) - began,
  });
  if (results.some(({ outcome }) => outcome !== "killed")) {
    yield* new MutationFailure({ message: "Review the Meerkat mutation outcomes" });
  }
});
