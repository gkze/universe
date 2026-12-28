import { Effect, FileSystem } from "effect";
import { ChildProcess } from "effect/process";
import { EvidenceError } from "#Evidence";
import { Run } from "effected/commands/Run";
import { copyInputs } from "#AutobrainMutation";
import { mutate } from "#Mutations";

const targets = [
  {
    file: "packages/autobrain/src/redact.blood",
    witness: "overlapping secrets go as one",
    conditions: ["start >= done", "s.value.is_empty()"],
  },
  {
    file: "packages/json-pointer/src/pointer.blood",
    witness: "RFC 6901 pointers and fragments preserve empty keys and escapes",
    conditions: ["text.is_empty()", "token.byte(i) == '~'"],
  },
] as const;
const run = (cwd: string, witness: string) =>
  Run.collect(
    ChildProcess.make("blood", ["test", "-k", witness, "--no-color"], {
      cwd,
      extendEnv: true,
      stdin: "ignore",
      env: { BLOOD_NO_VERDICT_CACHE: "1", RAYON_NUM_THREADS: "4" },
    }),
    { timeout: "2 minutes" },
  );

export const probeHit = (log: string, exit: number, location: string): boolean | undefined => {
  if (exit === 0 && log.includes("picked=1 executed=1 passed=1 failed=0 skipped=0 refused=0")) {
    return false;
  }
  if (
    exit === 1 &&
    log.includes("picked=1 executed=1 passed=0 failed=1 skipped=0 refused=0") &&
    log
      .split("\n")
      .some(
        (line) =>
          line.includes("blood trap: assertion_failed in ") && line.endsWith(` at ${location}`),
      )
  ) {
    return true;
  }
  return undefined;
};

const branchRecord = (
  file: string,
  edges: readonly { readonly record: string; readonly hit: boolean }[],
) =>
  [
    `SF:${file}`,
    ...edges.map(({ record }) => record),
    `BRF:${edges.length}`,
    `BRH:${edges.filter(({ hit }) => hit).length}`,
    "end_of_record",
  ].join("\n");

const observe = Effect.fn("policy.observe")(function* (
  cwd: string,
  target: (typeof targets)[number],
) {
  const { file, witness, conditions } = target;
  const fs = yield* FileSystem.FileSystem;
  const path = `${cwd}/${file}`;
  const source = yield* fs.readFileString(path);
  const clean = yield* run(cwd, witness);
  if (probeHit(clean.stdout + clean.stderr, clean.exitCode, "") !== false) {
    yield* new EvidenceError({ message: `Bad baseline for ${file}` });
  }
  const decisions = yield* Effect.forEach(conditions, (condition) =>
    Effect.gen(function* () {
      const token = `if ${condition} {`;
      const line = source.slice(0, source.indexOf(token)).split("\n").length;
      return yield* Effect.forEach(["false", "true"], (side, index) =>
        Effect.gen(function* () {
          // Only pure conditions are eligible. Stop exactly on the requested edge.
          const changed = mutate(source, token, `assert (${condition}) != ${side}\n${token}`);
          if (changed === undefined) {
            return yield* new EvidenceError({ message: `Ambiguous probe in ${file}` });
          }
          yield* fs.writeFileString(path, changed);
          const result = yield* run(cwd, witness);
          const hit = probeHit(result.stdout + result.stderr, result.exitCode, `${file}:${line}`);
          if (hit === undefined) {
            return yield* new EvidenceError({
              message: `Unexpected probe result for ${file}:${line}`,
            });
          }
          return { hit, record: `BRDA:${line},0,${index},${hit ? "1" : "-"}` };
        }),
      );
    }),
  );
  yield* fs.writeFileString(path, source);
  return branchRecord(file, decisions.flat());
});

export const bloodProfile = Effect.scoped(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    yield* copyInputs(cwd);
    const records = yield* Effect.forEach(targets, (target) => observe(cwd, target));
    return records.join("\n");
  }),
);
