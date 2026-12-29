/**
 * Explicit, expensive qualification. The fixture contains real workspace
 * manifests and Rust sources, but no generated bindings or native outputs.
 * All mutations stay in this private copy.
 */
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path, Schema } from "effect";
import { project, wrappers } from "#Inputs";
import { build } from "#Build";
import { expect } from "bun:test";
import { toml } from "#Cargo";

const members = Schema.Array(Schema.NonEmptyString);
const workspace = Schema.Struct({ workspace: Schema.Struct({ members }) });
const copyCrate = Effect.fn("oxlint.copyCrate")(function* (
  checkout: string,
  root: string,
  member: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const crate = `${checkout}/${member}`;
  const files = yield* fs.readDirectory(`${crate}/src`, { recursive: true });
  const sources = files.filter((name) => name.endsWith(".rs")).map((name) => `src/${name}`);
  const scripts = (yield* fs.exists(`${crate}/build.rs`)) ? ["build.rs"] : [];
  const inputs =
    member === project ? ["package.json", ...wrappers.map((name) => `src/${name}`)] : [];
  yield* Effect.forEach(["Cargo.toml", ...sources, ...scripts, ...inputs], (name) =>
    Effect.gen(function* () {
      const file = `${root}/${member}/${name}`;
      yield* fs.makeDirectory(path.dirname(file), { recursive: true });
      yield* fs.copyFile(`${crate}/${name}`, file);
    }),
  );
});

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const checkout = (yield* Path.Path).resolve(import.meta.dir, "../../..");
  const directory = `${checkout}/${project}/.build`;
  yield* fs.makeDirectory(directory, { recursive: true });
  const root = yield* fs.makeTempDirectoryScoped({ directory, prefix: "mutations-" });
  const manifest = yield* toml(yield* fs.readFileString(`${checkout}/Cargo.toml`));
  const parsed = yield* Schema.decodeUnknownEffect(workspace)(manifest);
  yield* Effect.forEach(parsed.workspace.members, (member) => copyCrate(checkout, root, member));
  yield* Effect.forEach(["Cargo.toml", "Cargo.lock"], (file) =>
    fs.copyFile(`${checkout}/${file}`, `${root}/${file}`),
  );
  return { fs, root, src: `${root}/${project}/src` };
});

type Trial = Effect.Success<typeof fixture>;
const unrelatedEdit = Effect.fn("oxlint.unrelatedMutation")(function* ({ fs, root }: Trial) {
  const original = yield* build(root, "build");
  yield* fs.writeFileString(`${root}/unrelated.ts`, "export const unrelated = 1;");
  const unrelated = yield* build(root, "verify");
  expect(unrelated.binary).toBe(original.binary);
  return original;
});

const wrapper = Effect.fn("oxlint.wrapperMutation")(function* (trial: Trial) {
  const { fs, root, src } = trial;
  const original = yield* unrelatedEdit(trial);
  yield* fs.writeFileString(`${src}/index.ts`, "\nexport const changed = true;\n", { flag: "a" });
  const changed = yield* build(root, "verify");
  expect(changed.binary).toBe(original.binary);
  return changed.binary;
});

const native = Effect.fn("oxlint.nativeMutation")(function* ({ fs, root, src }: Trial) {
  const file = `${src}/native.rs`;
  const original = yield* fs.readFileString(file);
  // Alter both emitted code and declaration documentation. A comment
  // alone can change the declaration while leaving machine code identical.
  const changed = original
    .replace("/// Lint `sourceText`", "/// Mutation control. Lint `sourceText`")
    .replace("invalid Oxlint config:", "invalid mutated Oxlint config:");
  expect(changed).toContain("invalid mutated Oxlint config:");
  yield* fs.writeFileString(file, changed);
  const result = yield* build(root, "build");
  expect(yield* fs.readFileString(`${src}/native.d.ts`)).toContain("Mutation control.");
  return result;
});

Testing.effect(
  "wrapper and native edits agree with independent clean Cargo and installed diagnostics",
  () =>
    Effect.gen(function* () {
      const trial = yield* fixture;
      const before = yield* wrapper(trial);
      const changed = yield* native(trial);
      expect(changed.binary).not.toBe(before);
      const qualified = yield* build(trial.root, "qualify");
      expect(qualified.comparison?.interfaces).toBe(changed.interfaces);
      expect(qualified.comparison?.binary).toBe(changed.binary);
      expect(qualified.installedDiagnostics).toBeDefined();
      expect(qualified.installedDiagnostics).toBe(qualified.comparison?.diagnostics);
    }).pipe(Effect.scoped),
);
