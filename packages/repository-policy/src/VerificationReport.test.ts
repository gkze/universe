import { Metrics, Profile, VerificationReport } from "#Evidence";
import { expect, test } from "bun:test";
import { Schema } from "effect";

const profile = {
  suite: "suite",
  tool: "tool",
  config: "config",
  version: "1",
  snapshot: "input",
  durationMs: 0,
};
const valid = Schema.is(VerificationReport);

test("requires relative artifact paths without traversal", () => {
  const check = Schema.is(Profile);
  expect(check({ ...profile, artifact: "reports/a.info" })).toBe(true);
  for (const artifact of ["../a.info", "/a.info", "a/../b", "a//b", String.raw`a\b`]) {
    expect(check({ ...profile, artifact })).toBe(false);
  }
});

test("distinguishes missing metrics from zero and rejects impossible counts", () => {
  const check = Schema.is(Metrics);
  const metrics = {
    lines: { hit: 0, found: 0 },
    branches: "unavailable",
    functions: "unavailable",
  };
  expect(check(metrics)).toBe(true);
  for (const hit of [-1, 0.5, 2]) {
    expect(check({ ...metrics, lines: { hit, found: 1 } })).toBe(false);
  }
  const coverage = {
    kind: "coverage",
    profiles: [
      { ...profile, artifact: "a.info", sha256: "digest", totals: metrics, includedFiles: 0 },
    ],
    observations: [],
    inventory: [],
    unobserved: [],
  };
  expect(valid({ schemaVersion: 1, evidence: coverage })).toBe(true);
  expect(valid({ schemaVersion: 2, evidence: coverage })).toBe(false);
  expect(valid({ schemaVersion: 1, evidence: { ...coverage, profiles: [] } })).toBe(false);
});

const accepts = (outcome: string) =>
  valid({
    schemaVersion: 1,
    evidence: {
      ...profile,
      kind: "mutation",
      results: [
        {
          id: "boundary",
          subject: { kind: "package", name: "demo", project: "packages/demo" },
          file: "packages/demo/src/Guard.ts",
          witness: "rejects invalid paths",
          durationMs: 1,
          outcome,
        },
      ],
    },
  });

test("requires an explicit mutation outcome", () => {
  for (const outcome of ["killed", "survived", "untested", "invalid", "timeout"]) {
    expect(accepts(outcome)).toBe(true);
  }
  expect(accepts("passed")).toBe(false);
});
