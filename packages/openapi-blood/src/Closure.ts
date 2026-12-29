/**
 * Blood owns package syntax, version resolution and locked tree verification.
 * Only the compiler's reachable package records enter the isolated build.
 */
import { Effect, FileSystem, Schema } from "effect";
import { InvalidGraph, filePath, tool } from "#Native";

const name = Schema.NonEmptyString;
const hash = Schema.String.check(Schema.isPattern(/^blake3:[a-f0-9]{64}$/u));
const revision = Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}$/u));
const local = Schema.Struct({ kind: Schema.Literal("workspace"), path: filePath });
const locked = Schema.Struct({
  kind: Schema.Literal("git"),
  path: filePath,
  url: name,
  commit: revision,
  hash,
});
const info = Schema.Struct({
  ok: Schema.Literal(true),
  command: Schema.Literal("info"),
  name,
  version: name,
  test_only: Schema.Literal(false),
  deps: Schema.Array(name),
  source: Schema.Union([local, locked]),
  entry: Schema.optionalKey(name),
  src: Schema.optionalKey(name),
  cache_path: Schema.optionalKey(filePath),
  cached: Schema.Boolean,
});
export type Package = typeof info.Type;
const decode = Schema.decodeEffect(Schema.fromJsonString(info));
const invalid = (message: string) => new InvalidGraph({ message });
const resolve = Effect.fn("generator.resolve")(function* (text: string, member: string) {
  const row = yield* decode(text);
  if (row.name !== member) {
    return yield* invalid(`Blood resolved ${member} to ${row.name}`);
  }
  return row;
});

export const closure = Effect.fn("generator.closure")(function* (
  workspace: string,
  packages: readonly string[],
) {
  const { run } = yield* tool();
  const pending = new Set(packages);
  const records: Package[] = [];
  for (const member of pending) {
    const text = yield* run(workspace, ["pkg", "info", member, "--json", "--frozen"]);
    const row = yield* resolve(text, member);
    records.push(row);
    for (const dep of row.deps) {
      pending.add(dep);
    }
  }
  return records;
});

const dependency = Schema.Struct({ name, version: name, rev: revision, hash, path: filePath });
const fetchReport = Schema.Struct({
  ok: Schema.Literal(true),
  command: Schema.Literal("fetch"),
  frozen: Schema.Literal(true),
  count: Schema.Int,
  deps: Schema.Array(dependency),
});
const fetchResult = Schema.decodeEffect(Schema.fromJsonString(fetchReport));
const identity = (item: typeof dependency.Type) =>
  JSON.stringify([item.name, item.version, item.rev, item.path, item.hash]);

const mounts = Effect.fn("generator.mounts")(function* (records: readonly Package[]) {
  const pins = new Map<string, string>();
  for (const { source, cached, cache_path: mount, name: id, version } of records) {
    if (source.kind === "git") {
      const key = source.hash.slice("blake3:".length);
      if (!cached || mount !== `.blood/pkgs/${key}`) {
        return yield* invalid(`Missing verified Blood dependency ${id}. Run blood pkg fetch.`);
      }
      pins.set(identity({ ...source, name: id, version, rev: source.commit }), mount);
    }
  }
  return pins;
});

const verifyPins = Effect.fn("generator.verifyPins")(function* (
  destination: string,
  pins: ReadonlyMap<string, string>,
) {
  const { run } = yield* tool();
  yield* run(destination, ["pkg", "lock", "--offline"]);
  const text = yield* run(destination, ["pkg", "fetch", "--offline", "--frozen", "--json"]);
  const { count, deps } = yield* fetchResult(text);
  const actual = new Set(deps.map((item) => identity(item)));
  if (
    count !== deps.length ||
    actual.size !== count ||
    count !== pins.size ||
    !actual.isSubsetOf(pins)
  ) {
    return yield* invalid("Isolated Blood lock differs from the requested workspace pins");
  }
  return deps;
});

/** The target is a fresh private workspace with its own manifests already in
 * place. The projected lock must account for exactly the requested pins. */
export const stageDependencies = Effect.fn("generator.dependencies")(function* (
  workspace: string,
  destination: string,
  records: readonly Package[],
) {
  const fs = yield* FileSystem.FileSystem;
  const pins = yield* mounts(records);
  const lock = yield* fs.readFile(`${workspace}/package.lock`);
  yield* fs.writeFile(`${destination}/package.lock`, lock, { flag: "wx" });
  yield* fs.makeDirectory(`${destination}/.blood/pkgs`, { recursive: true });
  yield* Effect.forEach(
    new Set(pins.values()),
    (mount) => fs.copy(`${workspace}/${mount}`, `${destination}/${mount}`, { overwrite: false }),
    { concurrency: 4, discard: true },
  );
  return yield* verifyPins(destination, pins);
});
