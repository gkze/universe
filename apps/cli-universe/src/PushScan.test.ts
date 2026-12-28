import * as Testing from "effected/bun/testing";
import { Effect, Result } from "effect";
import { pushRanges, scanPush } from "#PushScan";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { ScriptedSpawner } from "effected/commands/ScriptedSpawner";
import { expect } from "bun:test";

const base = "a".repeat(40);
const tip = "b".repeat(40);
const zero = "0".repeat(40);
const update = `HEAD ${tip} refs/heads/main ${base}`;

Testing.effect("accepts empty hook input at the CLI boundary", () =>
  Run.text(
    ChildProcess.make("bun", ["--no-install", `${import.meta.dir}/PushScan.ts`], {
      extendEnv: true,
      stdin: "ignore",
      env: { UNIVERSE_PUSH_REFS: "" },
    }),
    { trim: false },
  ).pipe(Effect.asVoid),
);

Testing.effect("scans each range independently, including a new tag and a forced update", () =>
  Effect.gen(function* () {
    const input = [
      update,
      `refs/tags/v1 ${base} refs/tags/v1 ${zero}`,
      `HEAD~1 ${base} refs/heads/rollback ${tip}`,
      `(delete) ${zero} refs/heads/old ${base}`,
      update,
      "",
    ].join("\n");
    expect(yield* pushRanges(input)).toEqual([`${base}..${tip}`, base, `${tip}..${base}`]);
    expect(yield* pushRanges("")).toEqual([]);
    expect(yield* pushRanges(`(delete) ${zero} refs/heads/old ${base}`)).toEqual([]);
  }),
);

Testing.effect("rejects a malformed second update before starting a scan", () =>
  Effect.gen(function* () {
    const fake = ScriptedSpawner.make(() => ({}));
    yield* Effect.forEach(
      [
        "bad",
        `HEAD --all refs/heads/main ${base}`,
        `HEAD ${zero} refs/heads/main ${base}`,
        `(delete) ${tip} refs/heads/main ${base}`,
      ],
      (invalid) => scanPush(`${update}\n${invalid}`).pipe(Effect.provide(fake.layer), Effect.flip),
    );
    expect(fake.spawns).toEqual([]);
  }),
);

Testing.effect("fails closed on shallow history and scanner failures", () =>
  Effect.gen(function* () {
    yield* Effect.forEach(["rev-parse", "gitleaks"], (failure) =>
      Effect.gen(function* () {
        const fake = ScriptedSpawner.make((command, args) => ({
          stdout: failure === "rev-parse" ? "true\n" : "false\n",
          exit: failure !== "rev-parse" && [command, ...args].includes(failure) ? 1 : 0,
        }));
        yield* scanPush(update).pipe(Effect.provide(fake.layer), Effect.flip);
        const last = fake.spawns.at(-1);
        expect([last?.command, ...(last?.args ?? [])]).toContain(failure);
      }),
    );
  }),
);

Testing.effect("rejects Git traversal errors even when Gitleaks exits zero", () =>
  Effect.gen(function* () {
    const fake = ScriptedSpawner.make((command) =>
      command === "git" ? { stdout: "false\n" } : { stderr: "fatal: missing parent\n" },
    );
    const failure = yield* scanPush(update).pipe(Effect.provide(fake.layer), Effect.flip);
    expect(failure._tag).toBe("InvalidPush");
    expect(failure.message).not.toContain("missing parent");
  }),
);

Testing.effect("passes only commit ranges to Gitleaks, including SHA-256 roots", () =>
  Effect.gen(function* () {
    const fake = ScriptedSpawner.make(() => ({ stdout: "false\n" }));
    const root = "f".repeat(64);
    yield* scanPush(`refs/tags/test;name ${root} refs/tags/v1 ${"0".repeat(64)}`).pipe(
      Effect.provide(fake.layer),
    );
    yield* scanPush(update).pipe(Effect.provide(fake.layer));
    const scans = fake.spawns.filter(({ command }) => command === "gitleaks");
    expect(scans).toHaveLength(2);
    const options = scans.map(({ args }) =>
      args.find((arg) => typeof arg === "string" && arg.startsWith("--log-opts=")),
    );
    expect(options[0]).toContain(` ${root}^{commit} --`);
    expect(options[1]).toContain(` ${base}^{commit}..${tip}^{commit} --`);
    expect(
      options.every(
        (args) => typeof args === "string" && args.includes("--root --diff-merges=first-parent"),
      ),
    ).toBe(true);
    expect(scans.every(({ args }) => args.includes("--log-level=error"))).toBe(true);
    expect(scans.every(({ args }) => args.includes("--redact"))).toBe(true);
  }),
);

Testing.effect("independent ranges cover each outgoing ancestor in a real merge DAG", () =>
  Effect.gen(function* () {
    const dir = yield* Testing.temporaryDirectory;
    const repository = {
      GIT_DIR: `${dir}/.git`,
      GIT_INDEX_FILE: `${dir}/.git/index`,
      GIT_WORK_TREE: dir,
      GIT_OBJECT_DIRECTORY: `${dir}/.git/objects`,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    };
    const git = (...args: readonly string[]) =>
      Run.text(
        ChildProcess.make("git", ["-C", dir, ...args], {
          stdin: "ignore",
          extendEnv: true,
          env: {
            ...repository,
            GIT_AUTHOR_NAME: "Fixture",
            GIT_AUTHOR_EMAIL: "fixture@example.invalid",
            GIT_COMMITTER_NAME: "Fixture",
            GIT_COMMITTER_EMAIL: "fixture@example.invalid",
          },
        }),
      ).pipe(Effect.map((text) => text.trim()));
    yield* git("init", "--object-format=sha1");
    const tree = yield* git("mktree");
    const commit = (label: string, ...parents: readonly string[]) =>
      git("commit-tree", tree, "-m", label, ...parents.flatMap((parent) => ["-p", parent]));
    const root = yield* commit("root");
    const left = yield* commit("left", root);
    const right = yield* commit("right", root);
    const merge = yield* commit("merge", left, right);
    const histories = [
      [root, [root]],
      [left, [root, left]],
      [right, [root, right]],
      [merge, [root, left, right, merge]],
    ] as const;
    for (const [from, excluded] of histories) {
      for (const [to, included] of histories) {
        const ranges = yield* pushRanges(
          `HEAD ${to} refs/heads/one ${from}\nHEAD ${from} refs/heads/two ${to}`,
        );
        const actual = yield* Effect.forEach(ranges, (range) => git("rev-list", range, "--"));
        const expected = [
          ...included.filter((oid) => !excluded.includes(oid)),
          ...excluded.filter((oid) => !included.includes(oid)),
        ];
        expect(new Set(actual.flatMap((lines) => lines.split("\n").filter(Boolean)))).toEqual(
          new Set(expected),
        );
      }
    }
    // A synthetic rule makes the oracle independent of changes in the
    // built-in detector set. Exercise the actual hook and Git log flags.
    const config = yield* Testing.writeFile(
      `${dir}/fixture.toml`,
      "[[rules]]\nid = 'fixture'\ndescription = 'fixture'\nregex = 'AUDIT_MARKER_631'\n",
    );
    yield* Testing.writeFile(`${dir}/sample.txt`, "AUDIT_MARKER_631\n");
    yield* git("add", "sample.txt");
    const marked = yield* git("write-tree");
    const first = yield* git("commit-tree", marked, "-m", "initial");
    const onlyMerge = yield* git("commit-tree", marked, "-p", left, "-p", right, "-m", "merge");
    const reverted = yield* commit("revert", onlyMerge);
    const accepts = (to: string, from: string) =>
      Run.text(
        ChildProcess.make("bun", ["--no-install", `${import.meta.dir}/PushScan.ts`], {
          cwd: dir,
          extendEnv: true,
          stdin: "ignore",
          env: {
            ...repository,
            GITLEAKS_CONFIG: config,
            UNIVERSE_PUSH_REFS: `HEAD ${to} refs/heads/main ${from}`,
          },
        }),
      ).pipe(Effect.result, Effect.map(Result.isSuccess));
    expect(yield* accepts(merge, zero)).toBe(true);
    expect(yield* accepts(first, zero)).toBe(false);
    expect(yield* accepts(onlyMerge, left)).toBe(false);
    expect(yield* accepts(reverted, root)).toBe(false);
    expect(yield* accepts(reverted, onlyMerge)).toBe(true);
  }),
);
