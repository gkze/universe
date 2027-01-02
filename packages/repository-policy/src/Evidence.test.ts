import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Schema } from "effect";
import { Profile, VerificationReport } from "#Evidence";
import { classify, exercise, mutate } from "#Mutations";
import { expect, test } from "bun:test";
import { inventoryOf, parseProfile, summarize } from "#Coverage";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { autobrainVerdict } from "#AutobrainMutation";

const file = "packages/sample/src/Source.ts";
const known = new Set([file]);
const record = `SF:${file}\nLF:2\nLH:0\nFNF:0\nFNH:0\nend_of_record\n`;
const read = (raw: string) => parseProfile(raw, "sample", known);

Testing.effect("separates zero hits, empty and unavailable metrics from unobserved files", () =>
  Effect.gen(function* () {
    const rows = yield* read(record);
    expect(summarize(rows, known)).toEqual({
      includedFiles: 1,
      totals: {
        lines: { hit: 0, found: 2 },
        functions: { hit: 0, found: 0 },
        branches: "unavailable",
      },
    });
    expect(summarize(rows, new Set()).totals.lines).toBe("unavailable");
    const branch = yield* read(record.replace("LF:2", "BRH:1\nBRF:2\nLF:2"));
    expect(summarize(branch, known).totals.branches).toEqual({ hit: 1, found: 2 });
  }),
);

Testing.effect("rejects truncated, foreign, repeated and impossible records", () =>
  Effect.gen(function* () {
    yield* Effect.forEach(
      [
        "",
        record + record,
        record.replace(file, "../outside.ts"),
        record.replace("end_of_record", ""),
        record.replace("LH:0", "LH:3"),
        record.replace("LH:0", "LH:-1"),
        record.replace("LH:0", ""),
        record.replace("LH:0", "LH:0\nLH:0"),
      ],
      (invalid) => Effect.flip(read(invalid)),
    );
  }),
);

test("excludes tests and declarations while retaining unimported production files", () => {
  const rows = inventoryOf([
    file,
    file,
    "packages/demo/Tests/Test.swift",
    "apps/tool/src/Bin.ts",
    "packages/demo/src/examples_tests.blood",
    "packages/demo/src/api.d.ts",
    "packages/demo/README.md",
  ]);
  expect(rows.filter(({ exclusion }) => exclusion === "included").map((row) => row.file)).toEqual([
    "apps/tool/src/Bin.ts",
    file,
  ]);
});

test("profile artifacts stay relative", () => {
  const valid = Schema.is(Profile);
  const profile = {
    suite: "suite",
    tool: "tool",
    config: "config",
    version: "1",
    snapshot: "input",
    durationMs: 0,
  };
  expect(valid({ ...profile, artifact: "a.info" })).toBe(true);
  expect(valid({ ...profile, artifact: "../a.info" })).toBe(false);
  expect(valid({ ...profile, artifact: "/a.info" })).toBe(false);
});

test("requires one literal change and a matching failing assertion", () => {
  expect(mutate("aa", "a", "b")).toBeUndefined();
  expect(mutate("a", "b", "c")).toBeUndefined();
  expect(mutate("a", "a", "$&")).toBe("$&");
  const fail = "(fail) suite > witness [0.10ms]\n 1 fail\nerror: expect(x)";
  expect(classify("witness", 1, fail)).toBe("killed");
  expect(classify("other", 1, fail)).toBe("invalid");
  expect(classify("witness", 1, fail.replace("expect(x)", "syntax"))).toBe("invalid");
  expect(classify("witness", 0, "0 pass\n0 fail")).toBe("invalid");
  expect(classify("witness", 0, "(pass) witness\n1 pass\n0 fail")).toBe("survived");
  expect(
    autobrainVerdict(1, "listed=0 picked=1 executed=1 passed=0 failed=1 skipped=0 refused=0"),
  ).toBe("invalid");
  expect(
    autobrainVerdict(
      1,
      "fail cases=1: blood failure: assert failed in autobrain:autobrain.redaction covers every matching offset including self overlaps (packages/autobrain/src/autobrain_tests.blood:661)\nlisted=0 picked=1 executed=1 passed=0 failed=1 skipped=0 refused=0",
    ),
  ).toBe("killed");
});

Testing.effect("failed baselines and timeouts cannot kill a mutant", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const target = `${yield* Testing.temporaryDirectory}/sample`;
    yield* fs.writeFileString(target, "original");
    const change = { before: "original", after: "changed" };
    expect(yield* exercise(target, change, Effect.succeed("killed"))).toBe("untested");
    expect(yield* exercise(target, change, Effect.succeed("timeout"))).toBe("timeout");
    expect(yield* fs.readFileString(target)).toBe("original");
    expect(yield* exercise(target, change, Effect.succeed("survived"))).toBe("survived");
    expect(yield* fs.readFileString(target)).toBe("changed");
  }),
);

Testing.effect("coverage CLI keeps unobserved files visible and rejects mixed snapshots", () =>
  Effect.gen(function* () {
    const cwd = yield* Testing.temporaryDirectory;
    // A linked worktree's hooks export GIT_DIR. Keep the fixture's git init
    // and the coverage command inside the same temporary repository.
    const options = {
      cwd,
      extendEnv: true,
      stdin: "ignore",
      env: {
        GIT_DIR: `${cwd}/.git`,
        GIT_WORK_TREE: cwd,
        GIT_INDEX_FILE: `${cwd}/.git/index`,
        GIT_COMMON_DIR: `${cwd}/.git`,
        GIT_OBJECT_DIRECTORY: `${cwd}/.git/objects`,
      },
    } as const;
    yield* Run.text(ChildProcess.make("git", ["init", "-q"], options));
    const absent = "packages/sample/src/Other.ts";
    yield* Testing.writeFile(`${cwd}/${file}`, "export {}");
    yield* Testing.writeFile(`${cwd}/${absent}`, "export {}");
    yield* Testing.writeFile(`${cwd}/sample.info`, record);
    const profile = {
      artifact: "sample.info",
      tool: "sample",
      version: "1",
      config: "test",
      suite: "sample",
      snapshot: "initial",
      durationMs: 0,
    };
    const manifest = `${cwd}/profiles.json`;
    yield* Testing.writeFile(manifest, JSON.stringify([profile]));
    const run = Run.text(
      ChildProcess.make(
        "bun",
        ["--no-install", `${import.meta.dir}/Bin.ts`, "coverage", cwd],
        options,
      ),
    );
    const { evidence } = yield* Schema.decodeUnknownEffect(
      Schema.fromJsonString(VerificationReport),
    )(yield* run);
    expect(evidence).toMatchObject({ kind: "coverage", unobserved: [absent] });
    yield* Testing.writeFile(
      manifest,
      JSON.stringify([profile, { ...profile, suite: "other", snapshot: "later" }]),
    );
    expect((yield* Effect.flip(run)).stdout).toContain("different input snapshots");
  }),
);
