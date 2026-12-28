import { Array, Effect, FileSystem, Path, Schema } from "effect";
import { EvidenceError, Metrics, Profile, digest, emit } from "#Evidence";
import type { Observation, Source } from "#Evidence";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";

const unitDepth = 2;
const tail = -1;
const exclusion = (file: string) => {
  if (
    /\/(?:[Tt]ests|fixtures)\/|(?:\.test|-test-helpers|_tests?|\/tests|\/VolumeFixture)\.[^.]+$/u.test(
      file,
    )
  ) {
    return "test";
  }
  if (/\/(?:Package\.swift|package\.blood)$|\.d\.ts$/u.test(file)) {
    return "manifest or declaration";
  }
  if (file === "packages/oxlint-effect/src/native.js") {
    return "generated";
  }
  return "included";
};

export const inventoryOf = (files: readonly string[]): readonly (typeof Source.Type)[] =>
  Array.dedupe(files)
    .filter((file) =>
      /^(?:apps|packages)\/[^/]+\/.+\.(?:ts|js|swift|rs|blood|lua|c|h|qnt|zsh|scm)$/u.test(file),
    )
    .toSorted()
    .map((file) => ({
      file,
      project: file.split("/").slice(0, unitDepth).join("/"),
      language: file.slice(file.lastIndexOf(".") + 1),
      exclusion: exclusion(file),
    }));

const malformed = (message: string) => new EvidenceError({ message });
const pair = (lines: readonly string[], prefix: string) => {
  const read = (suffix: string): number | undefined => {
    const fields = lines.filter((line) => line.startsWith(`${prefix + suffix}:`));
    const value = fields[0]?.slice(prefix.length + suffix.length + 1);
    if (value === undefined) {
      return value;
    }
    return fields.length === 1 && /^\d+$/u.test(value) ? Number(value) : Number.NaN;
  };
  const hit = read("H");
  const found = read("F");
  return hit === undefined && found === undefined ? "unavailable" : { hit, found };
};

export const parseProfile = Effect.fn("policy.parseProfile")(function* (
  source: string,
  suite: string,
  known: ReadonlySet<string>,
) {
  const chunks = source.trim().split(/^end_of_record\r?$/mu);
  if (chunks.length <= 1 || chunks.at(tail)?.trim() !== "") {
    return yield* malformed("Empty or truncated LCOV profile");
  }
  const rows = yield* Effect.forEach(chunks.slice(0, tail), (chunk) =>
    Effect.gen(function* () {
      const lines = chunk.trim().split(/\r?\n/u);
      const names = lines.filter((line) => line.startsWith("SF:"));
      const file = names[0]?.slice("SF:".length);
      if (names.length !== 1 || file === undefined || !known.has(file)) {
        return yield* malformed(`Expected one repository source per record in ${suite}`);
      }
      const metrics = yield* Schema.decodeUnknownEffect(Metrics)({
        lines: pair(lines, "L"),
        functions: pair(lines, "FN"),
        branches: pair(lines, "BR"),
      });
      if (
        metrics.lines === "unavailable" &&
        metrics.functions === "unavailable" &&
        metrics.branches === "unavailable"
      ) {
        return yield* malformed(`Missing coverage counts for ${file}`);
      }
      return { suite, file, metrics };
    }),
  );
  if (new Set(rows.map(({ file }) => file)).size !== rows.length) {
    return yield* malformed(`Duplicate source in ${suite}`);
  }
  return rows;
});

export const summarize = (
  rows: readonly (typeof Observation.Type)[],
  included: ReadonlySet<string>,
): { readonly totals: typeof Metrics.Type; readonly includedFiles: number } => {
  const eligible = rows.filter(({ file }) => included.has(file));
  const sum = (key: keyof typeof Metrics.Type) => {
    const pairs = eligible
      .map(({ metrics }) => metrics[key])
      .filter((value) => value !== "unavailable");
    if (pairs.length === 0) {
      return "unavailable" as const;
    }
    return Array.reduce(pairs, { hit: 0, found: 0 }, (acc, row) => ({
      hit: acc.hit + row.hit,
      found: acc.found + row.found,
    }));
  };
  return {
    includedFiles: eligible.length,
    totals: { lines: sum("lines"), functions: sum("functions"), branches: sum("branches") },
  };
};

const readArtifact = Effect.fn("policy.readArtifact")(function* (directory: string, file: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.realPath(directory);
  const target = yield* fs.realPath(path.join(root, file));
  if (!target.startsWith(root + path.sep) || (yield* fs.stat(target)).type !== "File") {
    yield* malformed("Expected a regular file inside the profile directory");
  }
  return yield* fs.readFileString(target);
});

const readProfiles = Effect.fn("policy.readProfiles")(function* (directory: string) {
  const profiles = yield* Schema.decodeUnknownEffect(
    Schema.fromJsonString(Schema.NonEmptyArray(Profile)),
  )(yield* readArtifact(directory, "profiles.json"));
  if (new Set(profiles.map(({ suite }) => suite)).size !== profiles.length) {
    yield* malformed("Duplicate suite");
  }
  if (new Set(profiles.map(({ snapshot }) => snapshot)).size !== 1) {
    yield* malformed("Cannot combine different input snapshots");
  }
  return profiles;
});

const sources = Effect.gen(function* () {
  const files = yield* Run.text(
    ChildProcess.make(
      "git",
      ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "apps", "packages"],
      { extendEnv: true, stdin: "ignore" },
    ),
    { trim: false },
  );
  const inventory = inventoryOf(files.split("\0"));
  const known = new Set(inventory.map(({ file }) => file));
  const included = new Set(
    inventory.filter(({ exclusion: reason }) => reason === "included").map(({ file }) => file),
  );
  return { inventory, known, included };
});
export const evidenceOf = Effect.fn("policy.evidenceOf")(function* (directory: string) {
  const { inventory, known, included } = yield* sources;
  const profiles = yield* readProfiles(directory);
  const entries = yield* Effect.forEach(profiles, (profile) =>
    Effect.gen(function* () {
      const raw = yield* readArtifact(directory, profile.artifact);
      const rows = yield* parseProfile(raw, profile.suite, known);
      return { rows, profile: { ...profile, sha256: digest(raw), ...summarize(rows, included) } };
    }),
  );
  const observations = entries.flatMap(({ rows }) => rows);
  const seen = new Set(observations.map(({ file }) => file));
  const unobserved = [...included].filter((file) => !seen.has(file));
  return {
    kind: "coverage" as const,
    profiles: Array.map(entries, ({ profile }) => profile),
    inventory,
    observations,
    unobserved,
  };
});

export const coverage = Effect.fn("policy.coverage")(function* (directory: string) {
  yield* emit(yield* evidenceOf(directory));
});
