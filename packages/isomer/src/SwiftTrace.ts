/**
 * Read SwiftPM's completed build events for the native qualification tests.
 * Count the execution events once. The separate "Compile" records describe
 * per-file bookkeeping and would double-count the "Compiling" events.
 */
import { Effect, FileSystem, Schema } from "effect";

const completed = Schema.Struct({
  cat: Schema.Literal("build"),
  ph: Schema.Literal("X"),
  name: Schema.NonEmptyString,
  args: Schema.Struct({ result: Schema.Literal("success") }),
});
const metadata = Schema.Struct({ ph: Schema.Literal("M") });
const trace = Schema.NonEmptyArray(Schema.Union([completed, metadata]));
const decode = Schema.decodeEffect(Schema.fromJsonString(trace));
const graph = Schema.Literal("Compute target dependency graph");
const names = (jobs: readonly string[], prefix: string) =>
  jobs
    .filter((job) => job.startsWith(prefix))
    .map((job) => job.slice(prefix.length))
    .toSorted();

export const readSwiftTrace = Effect.fn(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const records = yield* decode(yield* fs.readFileString(file));
  const jobs = records.filter((record) => record.ph === "X").map((record) => record.name);
  yield* Schema.decodeUnknownEffect(graph)(jobs.find((job) => job === graph.literal));
  return {
    compiled: names(jobs, "Compiling ").filter((job) => job.endsWith(".swift")),
    emitted: names(jobs, "Emitting module for "),
    linked: names(jobs, "Link "),
  };
});
export type SwiftTrace = Effect.Success<ReturnType<typeof readSwiftTrace>>;

const record = Schema.Struct({
  kind: Schema.String,
  payload: Schema.Struct({
    kind: Schema.optionalKey(Schema.String),
    testID: Schema.optionalKey(Schema.String),
  }),
});
const decodeEvent = Schema.decodeEffect(Schema.fromJsonString(record));

export const completedTests = Effect.fn(function* (events: string) {
  const fs = yield* FileSystem.FileSystem;
  const lines = (yield* fs.readFileString(events)).trim().split(/\r?\n/u);
  const records = yield* Effect.forEach(lines, (line) => decodeEvent(line));
  const ended = records.filter(
    ({ kind, payload }) => kind === "event" && payload.kind === "testEnded",
  );
  const ids = yield* Schema.decodeUnknownEffect(Schema.NonEmptyArray(Schema.String))(
    ended.map(({ payload }) => payload.testID),
  );
  return ids.toSorted();
});
