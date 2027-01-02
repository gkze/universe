import { Array, Effect, FileSystem, Schema } from "effect";
import { ChildProcess } from "effect/process";
import { EvidenceError } from "#Evidence";
import { Run } from "effected/commands/Run";

const last = -1;
const row = Schema.Tuple([
  Schema.NonEmptyString,
  Schema.NumberFromString,
  Schema.Literals(["0", "1"]),
]);
type Row = typeof row.Type;
export const lineRecord = (file: string, rows: readonly Row[]): string => {
  const lines = Array.dedupe(rows.map(([, line]) => line)).toSorted((left, right) => left - right);
  const hits = new Set(rows.filter((entry) => entry.at(last) === "1").map(([, line]) => line));
  const data = lines.map((line) => `DA:${line},${hits.has(line) ? 1 : 0}`);
  return [`SF:${file}`, ...data, `LF:${lines.length}`, `LH:${hits.size}`, "end_of_record"].join(
    "\n",
  );
};
const options = { extendEnv: true, stdin: "ignore" } as const;
const testFiles = Effect.fn("policy.luaTests")(function* (unit: string) {
  const fs = yield* FileSystem.FileSystem;
  const tests = `packages/${unit}/tests`;
  const files = (yield* fs.readDirectory(tests))
    .filter((name) => name.endsWith("_test.lua"))
    .map((name) => `${tests}/${name}`);
  // Run the canonical publication contract against each projected implementation.
  return ["mise-zoom", "mise-zeron"].includes(unit)
    ? [...files, "packages/mise-zed/tests/publish_test.lua"]
    : files;
});
const collect = Effect.fn("policy.luaCollect")(function* (unit: string, luaunit: string) {
  const fs = yield* FileSystem.FileSystem;
  const dir = yield* fs.makeTempDirectoryScoped();
  const library = `packages/${unit}/lib`;
  const sources = (yield* fs.readDirectory(library))
    .filter((name) => name.endsWith(".lua"))
    .toSorted()
    .map((file) => `${library}/${file}`);
  const files = yield* testFiles(unit);
  const results = yield* Effect.forEach(files, (test, index) =>
    Effect.gen(function* () {
      const output = `${dir}/${index}.hits`;
      yield* Run.text(
        ChildProcess.make(
          "luajit",
          ["packages/repository-policy/src/Coverage.lua", test, output, ...sources],
          {
            ...options,
            env: {
              LUA_PATH: `${library}/?.lua;${luaunit}/?.lua;;`,
              MISE_BREW_CASK_OPT_APPDIR: undefined,
            },
          },
        ),
        { timeout: "60 seconds" },
      );
      const raw = yield* fs.readFileString(output);
      const records = raw
        .trim()
        .split("\n")
        .map((line) => line.split("\t"));
      return yield* Schema.decodeUnknownEffect(Schema.NonEmptyArray(row))(records);
    }),
  );
  const rows = results.flat();
  if (!rows.some((entry) => entry.at(last) === "1"))
    yield* new EvidenceError({ message: `No execution detected in ${unit}` });

  return sources.map((file) =>
    lineRecord(
      file,
      rows.filter(([name]) => name === file),
    ),
  );
});

export const luaProfile = Effect.scoped(
  Effect.gen(function* () {
    const luaunit = yield* Run.text(ChildProcess.make("mise", ["where", "http:luaunit"], options));
    const units = ["mise-apple-sdk", "mise-sparkle", "mise-zed", "mise-zeron", "mise-zoom"];
    const records = yield* Effect.forEach(units, (unit) => collect(unit, luaunit.trim()));
    return records.flat().join("\n");
  }),
);
