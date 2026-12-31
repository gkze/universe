/**
 * Antfly generates the pinned SDK. Isomer delivers each top-level product
 * and locked dependency separately. Compare the union with the owner, then
 * run the generator's direct modes and a downstream offline Blood consumer.
 */
import * as Testing from "effected/bun/testing";
import { Config, Console, Effect, FileSystem, Path, Schema } from "effect";
import { contentsId, inspect, mountModes } from "@universe/antfly/SdkModes";
import { prepareSdk, publishSdk } from "@universe/antfly/Sdk";
import { Files } from "@universe/isomer";
import { consumer } from "@universe/antfly/SdkVerify";
import { expect } from "bun:test";
import { installation } from "#IsomerInstallation";
import { mutations } from "@universe/antfly/SdkMutations";
import { reference } from "@universe/antfly/SdkReference";

const mounts = ".blood/pkgs";
// Change one delivered file at a time. These edits exercise byte identity,
// independently of the owner's contract mutations and clean builds.
const edits = [
  "provenance.json",
  "package.lock",
  "http-serialization/src/request.blood",
  "json-schema/src/validation.blood",
];

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const workspace = (yield* Path.Path).resolve(import.meta.dir, "../../..");
  const spec = yield* Config.schema(Schema.NonEmptyString, "ANTFLY_OPENAPI_SPEC");
  const prepared = yield* prepareSdk({ workspace, spec });
  const root = yield* fs.realPath(yield* Testing.temporaryDirectory);
  const sdk = yield* publishSdk(prepared, `${root}/product`);
  const state = yield* fs.realPath(yield* Testing.temporaryDirectory);
  const entries = yield* inspect(sdk.output);
  return { fs, prepared, sdk, state, entries };
});
type Fixture = Effect.Success<typeof fixture>;

type Entries = Fixture["entries"];

// Each locked package has its own identity and fits the native plan limit.
// Use the owner's complete inventory, including empty directories.
const children = (entries: Entries, prefix: string) =>
  entries.filter(({ path }) => path.startsWith(prefix) && !path.slice(prefix.length).includes("/"));

const declare = (
  entries: Entries,
  { path, kind }: Entries[number],
): ReturnType<typeof Files.tree> | ReturnType<typeof Files.source> => {
  if (kind === "file") {
    return Files.source(path);
  }
  const prefix = `${path}/`;
  return Files.tree(
    Object.fromEntries(
      children(entries, prefix).map((entry) => [
        entry.path.slice(prefix.length),
        declare(entries, entry),
      ]),
    ),
  );
};

const requests = ({ entries, state, sdk }: Fixture) => {
  const containers = [".blood", mounts];
  const products = ["", ...containers.map((path) => `${path}/`)]
    .flatMap((prefix) => children(entries, prefix))
    .filter(({ path }) => !containers.includes(path));
  return products.map((entry) => {
    const { path } = entry;
    const prefix = path.slice(0, path.lastIndexOf("/") + 1);
    const name = path.slice(prefix.length);
    const tree = Files.tree({ [name]: declare(entries, entry) });
    return { path, prefix, request: installation(tree, state, sdk.output) };
  });
};
type Part = ReturnType<typeof requests>[number];

const check = Effect.fn(function* (entries: Entries, { path, prefix }: Part, destination: string) {
  const expected = entries
    .filter((item) => item.path === path || item.path.startsWith(`${path}/`))
    .map((item) => ({
      path: item.path.slice(prefix.length),
      kind: item.kind,
      digest: item.digest,
    }));
  const actual = yield* inspect(destination);
  expect(actual.map(({ path: name, kind, digest }) => ({ path: name, kind, digest }))).toEqual(
    expected,
  );
  // Materialized source files are data. Restore executable permissions only
  // in the verified consumer copy, using the package owner's mode inventory.
  expect(
    actual.every(({ kind, mode }) => kind === "directory" || /^[0-7][0246]{3}$/u.test(mode)),
  ).toBe(true);
});

const install = Effect.fn(function* (entries: Entries, part: Part, reused: boolean) {
  const first = yield* part.request;
  expect(first.reused).toBe(reused);
  yield* check(entries, part, first.destination);
  expect(yield* part.request).toEqual({ ...first, reused: true });
  yield* check(entries, part, first.destination);
  return { part, first };
});
type Installed = Effect.Success<ReturnType<typeof install>>;

const restoreModes = Effect.fn(function* (root: string, entries: Entries) {
  const fs = yield* FileSystem.FileSystem;
  for (const { path, kind, mode } of entries) {
    if (kind === "file" && mode === "0555") {
      yield* fs.chmod(`${root}/${path}`, Number.parseInt(mode, 8));
    }
  }
  yield* mountModes(root, true);
});

const assemble = Effect.fn(function* (
  { fs, entries, sdk }: Fixture,
  outputs: readonly Installed[],
) {
  const root = yield* Testing.temporaryDirectory;
  yield* fs.makeDirectory(`${root}/${mounts}`, { recursive: true });
  for (const {
    part: { path, prefix },
    first,
  } of outputs) {
    yield* fs.copy(`${first.destination}/${path.slice(prefix.length)}`, `${root}/${path}`);
  }
  yield* restoreModes(root, entries);
  const actual = yield* inspect(root);
  expect(actual).toEqual(entries);
  expect(contentsId(actual)).toBe(sdk.contents);
  return root;
});

const compareEdit = Effect.fn(function* (
  {
    changed,
    entries,
    product,
  }: { readonly changed: Entries; readonly entries: Entries; readonly product: string },
  { part, first }: Installed,
) {
  const { first: result } = yield* install(changed, part, part.path !== product);
  if (part.path === product) {
    expect(result.id).not.toBe(first.id);
    expect(result.artifact).not.toBe(first.artifact);
  } else {
    expect(result).toEqual({ ...first, reused: true });
  }
  yield* check(entries, part, first.destination);
});

const editAndRevert = Effect.fn(function* (
  { fs, sdk, entries }: Fixture,
  outputs: readonly Installed[],
  change: string,
) {
  const file = `${sdk.output}/${change}`;
  const original = yield* fs.readFile(file);
  yield* fs.writeFileString(file, "\n", { flag: "a" });
  const changed = yield* inspect(sdk.output);
  const product = change.split("/")[0] ?? change;
  yield* Effect.forEach(outputs, (output) => compareEdit({ changed, entries, product }, output));
  yield* fs.writeFile(file, original);
  yield* Effect.forEach(outputs, ({ part, first }) =>
    Effect.gen(function* () {
      expect(yield* part.request).toEqual({ ...first, reused: true });
      yield* check(entries, part, first.destination);
    }),
  );
  yield* Console.log(JSON.stringify({ change, product, reused: outputs.length - 1 }));
});

const verify = Effect.fn(function* (work: Fixture, root: string, products: number) {
  const { inputs, source } = work.prepared;
  const comparison = yield* reference(inputs.generator.path, source.bytes, root);
  expect(comparison.inventory).toBe(work.sdk.provenance.inventory);
  const example = yield* consumer(root);
  expect(example.passed).toBe(1);
  const { operations, validators, generator, compilerInputs } = work.sdk.provenance;
  yield* Console.log(
    JSON.stringify({
      sdk: work.sdk.contents,
      entries: work.entries.length,
      products,
      operations,
      validators,
      generator,
      compilerInputs,
      comparison,
      example,
    }),
  );
  // These are independent owner controls. Each compares against clean assembly.
  for (const { change, actual, expected } of yield* mutations(inputs)) {
    expect(actual).toBe(expected);
    yield* Console.log(JSON.stringify({ change, actual }));
  }
});

Testing.effect("Isomer delivers independently reusable pinned Antfly SDK outputs offline", () =>
  Effect.gen(function* () {
    const work = yield* fixture;
    const outputs = yield* Effect.forEach(requests(work), (part) =>
      install(work.entries, part, false),
    );
    expect(new Set(outputs.map(({ first }) => first.id)).size).toBe(outputs.length);
    expect(new Set(outputs.map(({ first }) => first.artifact)).size).toBe(outputs.length);
    yield* Effect.forEach(edits, (change) => editAndRevert(work, outputs, change));
    yield* verify(work, yield* assemble(work, outputs), outputs.length);
  }),
);
