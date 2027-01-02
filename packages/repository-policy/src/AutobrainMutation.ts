import { Clock, Effect, FileSystem, Path } from "effect";
import { MutationFailure, digest, emit } from "#Evidence";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { exercise } from "#Mutations";

const witness = "redaction covers every matching offset including self overlaps";
const file = "packages/autobrain/src/redact.blood";
const before = "from = at + 1";
const after = "from = at + s.value.len()";

export const autobrainVerdict = (exit: number, log: string): "killed" | "survived" | "invalid" => {
  if (exit === 0 && log.includes("picked=1 executed=1 passed=1 failed=0 skipped=0 refused=0"))
    return "survived";

  if (
    exit === 1 &&
    log.includes("picked=1 executed=1 passed=0 failed=1 skipped=0 refused=0") &&
    log.includes(
      `assert failed in autobrain:autobrain.${witness} (packages/autobrain/src/autobrain_tests.blood:`,
    )
  )
    return "killed";

  return "invalid";
};

const options = { extendEnv: true, stdin: "ignore" } as const;
const trial = (cwd: string) =>
  Run.collect(
    ChildProcess.make(
      "blood",
      ["test", "packages/antfly", "packages/autobrain", "-k", witness, "--no-color"],
      {
        ...options,
        cwd,
        env: { BLOOD_NO_VERDICT_CACHE: "1", RAYON_NUM_THREADS: "6" },
      },
    ),
    { timeout: "2 minutes" },
  ).pipe(
    Effect.map(({ exitCode, stderr, stdout }) =>
      autobrainVerdict(exitCode, `${stderr}\n${stdout}`),
    ),
    Effect.catch((error) =>
      Effect.succeed(error.kind === "timeout" ? ("timeout" as const) : ("invalid" as const)),
    ),
  );

export const copyInputs = Effect.fn("policy.autobrainInputs")(function* (cwd: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const inputs = yield* Run.text(
    ChildProcess.make(
      "git",
      [
        "ls-files",
        "--cached",
        "--others",
        "--exclude-standard",
        "-z",
        "--",
        "workspace.blood",
        "package.lock",
        "packages/*/package.blood",
        "packages/*/src/*.blood",
      ],
      options,
    ),
    { trim: false },
  );
  const hashes = yield* Effect.forEach(inputs.split("\0").filter(Boolean).toSorted(), (input) =>
    Effect.gen(function* () {
      const target = path.join(cwd, input);
      yield* fs.makeDirectory(path.dirname(target), { recursive: true });
      yield* fs.copyFile(input, target);
      return [input, digest(yield* fs.readFileString(target))];
    }),
  );
  return digest(JSON.stringify([hashes, before, after, witness]));
});

const check = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const cwd = yield* fs.makeTempDirectoryScoped();
  const snapshot = yield* copyInputs(cwd);
  const outcome = yield* exercise(`${cwd}/${file}`, { before, after }, trial(cwd));
  return { snapshot, outcome };
});

export const autobrainMutation = Effect.fn("policy.autobrainMutation")(function* () {
  const start = yield* Clock.currentTimeMillis;
  const version = yield* Run.text(ChildProcess.make("blood", ["--version"], options));
  const { snapshot, outcome } = yield* Effect.scoped(check);
  const durationMs = (yield* Clock.currentTimeMillis) - start;
  const subject = {
    kind: "blood-package",
    project: "packages/autobrain/package.blood",
    name: "autobrain",
  };
  yield* emit({
    kind: "mutation",
    suite: "autobrain-overlap",
    tool: "blood",
    version: version.trim(),
    config: "named test, verdict cache disabled, 120s per trial",
    snapshot,
    durationMs,
    results: [{ id: "skip-overlap", subject, file, witness, durationMs, outcome }],
  });
  if (outcome !== "killed")
    yield* new MutationFailure({ message: "Autobrain control did not fail its named assertion" });
});
