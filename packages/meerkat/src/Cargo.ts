/**
 * Ask Cargo for the outputs of this locked workspace. An old sibling in
 * target/release is never a substitute for the requested build artifact.
 */
import { Effect, FileSystem, Path, Schema } from "effect";
import { RuntimeInputError, runtime } from "#RuntimeInputs";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { environment } from "#Environment";

const text = Schema.NonEmptyString;
const target = Schema.Struct({
  name: text,
  src_path: text,
  kind: Schema.Array(text),
  crate_types: Schema.Array(text),
});
const owner = Schema.Struct({
  id: text,
  name: text,
  manifest_path: text,
  targets: Schema.Array(target),
});
const metadata = Schema.Struct({
  workspace_root: text,
  target_directory: text,
  packages: Schema.Array(owner),
});
const artifact = Schema.Struct({
  reason: Schema.Literal("compiler-artifact"),
  package_id: text,
  manifest_path: text,
  target,
  filenames: Schema.Array(text),
  executable: Schema.NullOr(text),
});
const finished = Schema.Struct({
  reason: Schema.Literal("build-finished"),
  success: Schema.Literal(true),
});
const auxiliary = Schema.Struct({
  reason: Schema.Literals(["compiler-message", "build-script-executed"]),
});
const decode = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Union([artifact, finished, auxiliary])),
);
const invalid = (message: string) => new RuntimeInputError({ message });
type Product = {
  readonly package: string;
  readonly name: string;
  readonly kind: "staticlib" | "bin";
};
export const runtimeLibrary = {
  package: runtime,
  name: "meerkat_runtime",
  kind: "staticlib",
} as const;
export const binary = (name: string): Product => ({ package: name, name, kind: "bin" });
type Environment = Readonly<Record<string, string>>;

// A release build reports a JSON record for every transitive crate.
const cargoOutputLimit = 64_000_000;
const run = Effect.fn("meerkat.cargo")(function* (
  cwd: string,
  args: readonly string[],
  extra: Environment,
) {
  const env = { ...(yield* environment("cargo")), ...extra };
  return yield* Run.text(
    ChildProcess.make("cargo", args, { cwd, env, extendEnv: false, stdin: "ignore" }),
    { trim: false, maxOutputBytes: cargoOutputLimit },
  );
});
export const workspace = Effect.fn("meerkat.workspace")(function* (root: string) {
  const report = yield* run(
    root,
    ["metadata", "--locked", "--no-deps", "--format-version", "1"],
    {},
  );
  return yield* Schema.decodeEffect(Schema.fromJsonString(metadata))(report);
});
const matches = (item: Product, entry: typeof target.Type) =>
  entry.name === item.name &&
  entry.crate_types.includes(item.kind) &&
  (entry.kind.includes(item.kind) || (item.kind === "staticlib" && entry.kind.includes("lib")));

const selectTarget = Effect.fn("meerkat.selectTarget")(function* (
  product: Product,
  report: typeof metadata.Type,
) {
  const candidates = report.packages
    .filter((crate) => crate.name === product.package)
    .flatMap((crate) =>
      crate.targets.filter((entry) => matches(product, entry)).map((entry) => ({ crate, entry })),
    );
  const [selected] = candidates;
  if (candidates.length !== 1 || selected === undefined) {
    return yield* invalid(`Ambiguous Cargo target: ${product.name}`);
  }
  return selected;
});

const last = -1;
const completed = Effect.fn("meerkat.completed")(function* (stdout: string) {
  const events = yield* Effect.forEach(stdout.trim().split(/\r?\n/u), (line) => decode(line));
  const final = events.filter((event) => event.reason === "build-finished");
  if (final.length !== 1 || events.at(last) !== final[0]) {
    return yield* invalid("Missing or ambiguous Cargo completion");
  }
  return events.filter((event) => event.reason === "compiler-artifact");
});

const output = Effect.fn("meerkat.output")(function* (
  product: Product,
  selected: Effect.Success<ReturnType<typeof selectTarget>>,
  stdout: string,
) {
  const artifacts = (yield* completed(stdout)).filter(
    (row) =>
      row.package_id === selected.crate.id &&
      row.manifest_path === selected.crate.manifest_path &&
      row.target.src_path === selected.entry.src_path &&
      matches(product, row.target),
  );
  const [row] = artifacts;
  if (artifacts.length !== 1 || row === undefined) {
    return yield* invalid(`Expected one Cargo artifact for ${product.name}`);
  }
  const files = row.filenames.filter((file) =>
    product.kind === "bin" ? file === row.executable : file.endsWith(".a"),
  );
  const [file] = files;
  if (files.length !== 1 || file === undefined) {
    return yield* invalid(`Missing or ambiguous output: ${product.name}`);
  }
  return file;
});

const checkedPath = Effect.fn("meerkat.checkedPath")(function* (directory: string, file: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (!path.isAbsolute(file) || (yield* fs.lstat(file)).type !== "File") {
    return yield* invalid(`Invalid Cargo artifact: ${file}`);
  }
  const location = yield* fs.realPath(file);
  if (!location.startsWith((yield* fs.realPath(directory)) + path.sep)) {
    return yield* invalid(`Artifact outside Cargo target: ${file}`);
  }
  return location;
});

export const cargoBuild = Effect.fn("meerkat.cargoBuild")(function* (
  root: string,
  product: Product,
  { report, env }: { readonly report: typeof metadata.Type; readonly env: Environment },
) {
  const fs = yield* FileSystem.FileSystem;
  if ((yield* fs.realPath(root)) !== report.workspace_root) {
    return yield* invalid("Unexpected Cargo workspace");
  }
  const selected = yield* selectTarget(product, report);
  const selection = product.kind === "bin" ? ["--bin", product.name] : ["--lib"];
  const stdout = yield* run(
    root,
    [
      "build",
      "--locked",
      "--release",
      "--message-format=json-render-diagnostics",
      "--package",
      product.package,
      ...selection,
    ],
    env,
  );
  const file = yield* output(product, selected, stdout);
  return { name: product.name, path: yield* checkedPath(report.target_directory, file) };
});

export type CargoProduct = Effect.Success<ReturnType<typeof cargoBuild>>;
