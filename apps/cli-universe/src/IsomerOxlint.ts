/**
 * Exercise the Oxlint package through Isomer's public client. The owner
 * compares clean Cargo products and probes the relocated package. Isomer
 * owns the snapshot and installation while Cargo remains a trusted tool.
 */
import * as Testing from "effected/bun/testing";
import { Console, Effect, FileSystem, Schema } from "effect";
import { ChildProcess } from "effect/process";
import { Files } from "@universe/isomer";
import { Run } from "effected/commands/Run";
import { expect } from "bun:test";
import { installation } from "#IsomerInstallation";
import { product } from "#IsomerNative";

export const retain = Effect.fn(function* (
  trial: { readonly src: string; readonly state: string },
  expected: Pick<Effect.Success<ReturnType<typeof product>>, "binary" | "interfaces">,
) {
  const installed = yield* product(trial.src);
  expect(installed).toMatchObject({ binary: expected.binary, interfaces: expected.interfaces });
  const tree = Files.tree(
    Object.fromEntries(installed.names.map((name) => [name, Files.source(name)])),
  );
  const receipt = yield* installation(tree, trial.state, trial.src);
  expect(yield* product(receipt.destination)).toEqual(installed);
  return { output: installed.output, destination: receipt.destination, reused: receipt.reused };
});

const packageTree = (names: readonly string[]) => {
  const sources = names.map((name) => [name, Files.source(`src/${name}`)] as const);
  return Files.tree({
    "package.json": Files.source("package.json"),
    src: Files.tree(Object.fromEntries(sources)),
  });
};

const checkFiles = Effect.fn("Isomer.checkFiles")(function* (
  sources: string,
  destination: string,
  names: readonly string[],
) {
  const fs = yield* FileSystem.FileSystem;
  expect((yield* fs.readDirectory(destination)).toSorted()).toEqual(["package.json", "src"]);
  expect((yield* fs.readDirectory(`${destination}/src`)).toSorted()).toEqual([...names]);
  const digest = (root: string, name: string) =>
    fs.readFile(`${root}/${name}`).pipe(Effect.map((bytes) => Bun.SHA256.hash(bytes, "hex")));
  yield* Effect.forEach(["package.json", ...names.map((name) => `src/${name}`)], (name) =>
    Effect.gen(function* () {
      expect(yield* digest(destination, name)).toBe(yield* digest(sources, name));
    }),
  );
});

const entry = Schema.Struct({
  types: Schema.Literal("./src/index.ts"),
  default: Schema.Literal("./src/index.js"),
});
const manifest = Schema.Struct({ exports: Schema.Struct({ ".": entry }) });
const decode = Schema.decodeEffect(Schema.fromJsonString(manifest));

// Resolve the public type export from a disposable external consumer. Preserve
// the link so that the installed package sees the consumer's pinned peers.
const consumer = Effect.fn(function* (destination: string, changed: boolean) {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* Testing.temporaryDirectory;
  const peers = `${import.meta.dir}/../../../packages/oxlint-effect/node_modules`;
  const modules = `${directory}/node_modules`;
  yield* fs.makeDirectory(`${modules}/@universe`, { recursive: true });
  yield* fs.symlink(destination, `${modules}/@universe/oxlint-effect`);
  for (const name of ["effect", "oxlint"]) {
    yield* fs.symlink(yield* fs.realPath(`${peers}/${name}`), `${modules}/${name}`);
  }
  yield* fs.writeFileString(
    `${directory}/consumer.ts`,
    `
import * as api from "@universe/oxlint-effect";
const severity: api.Severity = "Warning";
const diagnostic: api.Diagnostic["severity"] = severity;
const config: api.OxlintConfig = { rules: { "no-debugger": "off" } };
export const check = api.lintText("probe.ts", "debugger;", config);
export const changed: "changed" extends keyof typeof api ? true : false = ${String(changed)};
export { diagnostic };
`,
  );
  return directory;
});

const checkWrapper = Effect.fn(function* (
  first: { readonly id: string; readonly destination: string },
  changed: boolean,
) {
  const fs = yield* FileSystem.FileSystem;
  yield* decode(yield* fs.readFileString(`${first.destination}/package.json`));
  const cwd = yield* consumer(first.destination, changed);
  yield* Run.text(
    ChildProcess.make(
      "tsrs",
      [
        "--ignoreConfig",
        "--noEmit",
        "--strict",
        "--skipLibCheck",
        "--preserveSymlinks",
        "--target",
        "esnext",
        "--module",
        "preserve",
        "--moduleResolution",
        "bundler",
        "consumer.ts",
      ],
      { cwd, extendEnv: true, stdin: "ignore" },
    ),
  );
  const probe =
    'import * as api from "@universe/oxlint-effect"; process.stdout.write(String(api.changed))';
  const marker = yield* Run.text(
    ChildProcess.make(process.execPath, ["--no-install", "-e", probe], {
      cwd,
      stdin: "ignore",
    }),
  );
  expect(marker).toBe(changed ? "true" : "undefined");
  yield* Console.log(JSON.stringify({ changed, id: first.id, marker }));
});

const packageRequest = Effect.fn(function* (state: string, directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const sources = yield* fs.realPath(directory);
  const names = (yield* fs.readDirectory(`${sources}/src`)).toSorted();
  return { sources, names, request: installation(packageTree(names), state, sources) };
});

export const install = Effect.fn("Isomer.installOxlint")(function* (
  state: string,
  directory: string,
  changed: boolean,
) {
  const { sources, names, request } = yield* packageRequest(state, directory);
  const first = yield* request;
  expect(first.reused).toBe(false);
  const verify = checkFiles(sources, first.destination, names);
  yield* verify;
  yield* checkWrapper(first, changed).pipe(Effect.scoped);
  expect(yield* request).toEqual({ ...first, reused: true });
  yield* verify;
  return first.destination;
});
