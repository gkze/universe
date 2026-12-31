/**
 * Compare a declared host operation with a previous verified observation.
 * Consumers supply the input layout. This prediction cannot authorize a
 * native invocation or replace an execution provider's read evidence.
 */
import { Config, Data, Effect, FileSystem, Option } from "effect";

export type Operation = {
  readonly recipe: string;
  readonly root: string;
  readonly required: readonly string[];
  readonly optional: readonly string[];
  readonly directory: string;
  readonly exclude: readonly string[];
  readonly environment: readonly string[];
  readonly tools: readonly string[];
  readonly outputs: readonly string[];
};

export type Checkpoint = {
  readonly key: string;
  readonly output: string;
  readonly destination: string;
};

class Unobserved extends Data.TaggedError("Unobserved")<{ readonly name: string }> {}

const digest = (bytes: string | Uint8Array) => `sha256:${Bun.SHA256.hash(bytes, "hex")}`;
const hash = (value: unknown) => digest(JSON.stringify(value));

const file = Effect.fn("Isomer.observeFile")(function* (path: string) {
  const fs = yield* FileSystem.FileSystem;
  const info = yield* fs.lstat(path);
  if (info.type !== "File" || !Option.contains(info.nlink, 1n)) {
    return yield* new Unobserved({ name: path });
  }
  return digest(yield* fs.readFile(path));
});

export const observeFiles = Effect.fn("Isomer.observeFiles")(function* (
  directory: string,
  names: readonly string[],
) {
  const fs = yield* FileSystem.FileSystem;
  if ((yield* fs.lstat(directory)).type !== "Directory") {
    return yield* new Unobserved({ name: directory });
  }
  const records = yield* Effect.forEach(names.toSorted(), (name) =>
    file(`${directory}/${name}`).pipe(Effect.map((value) => [name, value] as const)),
  );
  return { files: Object.fromEntries(records), output: hash(records) };
});

const membership = Effect.fn("Isomer.membership")(function* (
  directory: string,
  exclude: readonly string[],
) {
  const fs = yield* FileSystem.FileSystem;
  const names = yield* fs.readDirectory(directory, { recursive: true });
  const included = yield* Effect.filter(names, (name) =>
    fs
      .lstat(`${directory}/${name}`)
      .pipe(Effect.map(({ type }) => !exclude.includes(name) && type !== "Directory")),
  );
  return yield* observeFiles(directory, included);
});

const tool = Effect.fn("Isomer.observeTool")(function* (name: string, path: string) {
  const fs = yield* FileSystem.FileSystem;
  const entry = Bun.which(name, { PATH: path });
  if (entry === null) {
    return yield* new Unobserved({ name });
  }
  const resolved = yield* fs.realPath(entry);
  const info = yield* fs.stat(resolved);
  if (info.type !== "File") {
    return yield* new Unobserved({ name });
  }
  return [name, entry, resolved, info.mode, digest(yield* fs.readFile(resolved))] as const;
});

const context = Effect.fn("Isomer.observeContext")(function* (operation: Operation) {
  const variables = yield* Effect.forEach(operation.environment.toSorted(), (name) =>
    Config.option(Config.String(name)).pipe(
      Effect.map((value) => [name, Option.getOrNull(value)] as const),
    ),
  );
  const path = yield* Config.String("PATH");
  const tools = yield* Effect.forEach(operation.tools.toSorted(), (name) => tool(name, path));
  return hash([variables, tools]);
});

export const observe = Effect.fn("Isomer.observe")(function* (operation: Operation) {
  const fs = yield* FileSystem.FileSystem;
  const { root, required, optional, directory, exclude } = operation;
  const present = yield* Effect.filter(optional, (name) =>
    fs.lstat(`${root}/${name}`).pipe(
      Effect.as(true),
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed(false),
      ),
    ),
  );
  const fixed = yield* observeFiles(root, [...required, ...present]);
  const tree = yield* membership(directory, exclude);
  return hash([operation, fixed.output, tree.output, yield* context(operation)]);
});

const matches = (directory: string, names: readonly string[], output: string) =>
  observeFiles(directory, names).pipe(
    Effect.map((result) => result.output === output),
    Effect.catch(() => Effect.succeed(false)),
  );

export const predictor = "packages/isomer/src/Observation.ts#predict";
export const predict = Effect.fn("Isomer.predict")(function* (
  operation: Operation,
  prior?: Checkpoint,
) {
  const key = yield* observe(operation);
  const unchanged =
    prior !== undefined &&
    key === prior.key &&
    (yield* matches(operation.directory, operation.outputs, prior.output)) &&
    (yield* matches(prior.destination, operation.outputs, prior.output));
  return { predictor, key, launch: !unchanged };
});
