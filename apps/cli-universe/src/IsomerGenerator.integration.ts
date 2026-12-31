/**
 * Build one OpenAPI Blood generator on the trusted host. Isomer snapshots
 * and installs its two data outputs independently. The generator checks the
 * installed client and the test reads the installed endpoint inventory.
 */
import * as Testing from "effected/bun/testing";
import { Console, Effect, FileSystem, Path, Schema } from "effect";
import { ChildProcess } from "effect/process";
import { Files } from "@universe/isomer";
import { Run } from "effected/commands/Run";
import { buildGenerator } from "@universe/openapi-blood/Generator";
import { digest } from "@universe/openapi-blood/Native";
import { expect } from "bun:test";
import { installation } from "#IsomerInstallation";

const client = "client.blood";
const inventory = "inventory.json";
const original = { title: "Example", operation: "sample", status: "200" };
const contract = ({ title, operation, status }: typeof original) => `openapi: 3.0.3
info: {title: ${title}, version: '1'}
paths:
  /sample:
    get:
      operationId: ${operation}
      responses:
        '${status}': {description: Success}
`;

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const workspace = (yield* Path.Path).resolve(import.meta.dir, "../../..");
  const generator = yield* buildGenerator({ workspace });
  expect(digest(yield* fs.readFile(generator.path))).toBe(generator.identity);
  const sources = yield* fs.realPath(yield* Testing.temporaryDirectory);
  const state = yield* fs.realPath(yield* Testing.temporaryDirectory);
  const run = (output: string, ...flags: readonly string[]) =>
    ChildProcess.make(generator.path, ["api.yaml", "probe", output, ...flags], {
      cwd: sources,
      env: {},
      extendEnv: false,
      stdin: "ignore",
    });
  yield* Console.log(JSON.stringify({ action: generator.action, identity: generator.identity }));
  return { fs, sources, state, run };
});
type Fixture = Effect.Success<typeof fixture>;

const install = Effect.fn(function* ({ fs, sources, state }: Fixture, name: string) {
  const output = Files.tree({ [name]: Files.source(name) });
  const request = installation(output, state, sources);
  const first = yield* request;
  const check = Effect.gen(function* () {
    expect(yield* fs.readDirectory(first.destination)).toEqual([name]);
    expect(yield* fs.readFile(`${first.destination}/${name}`)).toEqual(
      yield* fs.readFile(`${sources}/${name}`),
    );
  });
  yield* check;
  expect(yield* request).toEqual({ ...first, reused: true });
  yield* check;
  return first;
});

const endpoint = Schema.Struct({
  operation_id: Schema.String,
  key: Schema.Literal("sample"),
  path: Schema.Literal("/sample"),
});
const report = Schema.Struct({ endpoints: Schema.Tuple([endpoint]) });
const decode = Schema.decodeEffect(Schema.fromJsonString(report));

const generate = Effect.fn(function* (work: Fixture, spec: typeof original) {
  const { fs, sources, run } = work;
  yield* fs.writeFileString(`${sources}/api.yaml`, contract(spec));
  yield* Run.text(run(client));
  yield* Run.text(run(inventory, "--inventory"));
  const source = yield* install(work, client);
  const index = yield* install(work, inventory);
  yield* Run.text(run(`${source.destination}/${client}`, "--check"));
  const data = yield* decode(yield* fs.readFileString(`${index.destination}/${inventory}`));
  expect(data.endpoints[0].operation_id).toBe(spec.operation);
  return { source, index };
});

type Outputs = Effect.Success<ReturnType<typeof generate>>;
const replay = (result: Outputs) => ({
  source: { ...result.source, reused: true },
  index: { ...result.index, reused: true },
});

const changed = (before: Outputs["source"], after: Outputs["source"]) => {
  expect(after.reused).toBe(false);
  expect(after.id).not.toBe(before.id);
  expect(after.artifact).not.toBe(before.artifact);
};

// A response status changes the client alone. Operation ID casing is
// preserved in the inventory but normalized in generated Blood names.
const mutations = Effect.fn(function* (work: Fixture, baseline: Outputs) {
  const status = yield* generate(work, { ...original, status: "201" });
  changed(baseline.source, status.source);
  expect(status.index).toEqual(replay(baseline).index);
  const stale = yield* Run.collect(work.run(`${baseline.source.destination}/${client}`, "--check"));
  expect(stale.exitCode).toBe(1);
  expect(stale.stderr).toContain("generated client is stale");
  const casing = yield* generate(work, { ...original, operation: "Sample" });
  changed(baseline.index, casing.index);
  expect(casing.source).toEqual(replay(baseline).source);
});

Testing.effect("Isomer replays only the unchanged OpenAPI Blood outputs across edits", () =>
  Effect.gen(function* () {
    const work = yield* fixture;
    const baseline = yield* generate(work, original);
    expect(baseline.source.reused).toBe(false);
    expect(baseline.index.reused).toBe(false);
    const metadata = yield* generate(work, { ...original, title: "Revised" });
    expect(metadata).toEqual(replay(baseline));
    yield* mutations(work, baseline);
    expect(yield* generate(work, original)).toEqual(replay(baseline));
  }),
);
