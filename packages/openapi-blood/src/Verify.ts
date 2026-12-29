/**
 * Compile the original workspace directly in a fresh Blood database.
 * The reference reads the complete checkout independently.
 */
import { Effect, FileSystem, Schema } from "effect";
import { InvalidGraph, digest, tool } from "#Native";
import { accept, manifests } from "#Inputs";
import { ChildProcess } from "effect/process";
import type { Options } from "#Generator";
import { Run } from "effected/commands/Run";
import { buildGenerator } from "#Generator";

const contract = `openapi: 3.0.3
info: {title: Example, version: '1'}
paths:
  /sample:
    get:
      operationId: sample
      responses:
        '200': {description: Success}
`;
const endpoint = Schema.Struct({
  operation_id: Schema.Literal("sample"),
  path: Schema.Literal("/sample"),
  key: Schema.Literal("sample"),
});
const inventory = Schema.fromJsonString(Schema.Struct({ endpoints: Schema.Tuple([endpoint]) }));
const failure = (message: string) => new InvalidGraph({ message });
const isolated = Effect.fn("generator.isolated")(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "generator-check-" }));
});
const command =
  (cwd: string, path: string) =>
  (output: string, ...flags: readonly string[]) =>
    ChildProcess.make(path, ["api.yaml", "probe", output, ...flags], {
      cwd,
      env: {},
      extendEnv: false,
      stdin: "ignore",
    });
const sample = Effect.fn("generator.sample")(function* (path: string) {
  const fs = yield* FileSystem.FileSystem;
  const cwd = yield* isolated();
  const run = command(cwd, path);
  yield* fs.writeFileString(`${cwd}/api.yaml`, contract);
  yield* Run.text(run("client.blood"));
  yield* Run.text(run("client.blood", "--check"));
  yield* Run.text(run("inventory.json", "--inventory"));
  const source = yield* fs.readFileString(`${cwd}/client.blood`);
  const report = yield* fs.readFileString(`${cwd}/inventory.json`);
  return { cwd, source, report, run };
});
export const exercise = Effect.fn("generator.exercise")(function* (path: string) {
  const fs = yield* FileSystem.FileSystem;
  const { cwd, source, report, run } = yield* sample(path);
  yield* Schema.decodeEffect(inventory)(report);
  if (!source.includes("namespace probe") || !source.includes("call_sample(")) {
    return yield* failure("Generated client omitted its namespace or expected operation");
  }
  yield* fs.writeFileString(`${cwd}/client.blood`, "stale");
  const stale = yield* Run.collect(run("client.blood", "--check"));
  if (stale.exitCode !== 1 || !stale.stderr.includes("generated client is stale")) {
    return yield* failure("Generator failed to reject stale client output");
  }
  return {
    contract: digest(contract),
    source: digest(source),
    inventory: digest(report),
    stale: { exit: stale.exitCode, diagnostic: digest(stale.stderr) },
  };
});

const clean = Effect.fn("generator.clean")(function* (workspace: string) {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* isolated();
  const { run } = yield* tool();
  const path = `${root}/compiler`;
  const database = ["--db", `${root}/db`];
  yield* run(workspace, ["pkg", "fetch", "--offline", "--frozen"]);
  yield* accept(workspace, run, database);
  yield* run(workspace, [
    "build",
    "openapiblood.main",
    "--release",
    "--frozen",
    ...database,
    "-o",
    path,
  ]);
  return {
    identity: digest(yield* fs.readFile(path)),
    settings: yield* manifests(workspace),
    generated: yield* exercise(path),
  };
});

type Request = Pick<Options, "workspace">;
type Build = Pick<
  Effect.Success<ReturnType<typeof buildGenerator>>,
  "action" | "identity" | "path"
>;

export const reproduce = Effect.fn("generator.reproduce")(function* (first: Build, repeat: Build) {
  if (first.path === repeat.path || first.action !== repeat.action) {
    return yield* failure("Expected independent generator builds of the same action");
  }
  if (repeat.identity !== first.identity) {
    return yield* failure(`Generator action ${first.action} did not reproduce`);
  }
  return {
    purpose: "reproducibility",
    workspace: "projected",
    action: first.action,
    identity: first.identity,
    binaryEqual: true,
    result: "match",
  } as const;
});

export const verifyGenerator = Effect.fn("generator.verify")(function* (options: Request) {
  const first = yield* buildGenerator(options);
  const generated = yield* exercise(first.path);
  const repeat = yield* buildGenerator(options);
  const projected = yield* reproduce(first, repeat);
  if (JSON.stringify(generated) !== JSON.stringify(yield* exercise(repeat.path))) {
    return yield* failure("Generator behavior changed between clean projected builds");
  }
  const reference = yield* clean(options.workspace);
  if (JSON.stringify(generated) !== JSON.stringify(reference.generated)) {
    return yield* failure("Packaged client, inventory or diagnostics differ from direct Blood");
  }
  return {
    action: first.action,
    identity: first.identity,
    closure: first.closure,
    reference: {
      purpose: "behavior" as const,
      workspace: "full" as const,
      result: "match" as const,
      identity: reference.identity,
      settings: reference.settings,
      binaryEqual: first.identity === reference.identity,
    },
    projected,
    generated,
  };
}, Effect.scoped);
