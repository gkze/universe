/**
 * Explicit, expensive qualification. The fixture contains real workspace
 * manifests and Rust sources, but no generated bindings or native outputs.
 * All mutations stay in this private copy.
 */
import * as Testing from "effected/bun/testing";
import { Effect } from "effect";
import { expect } from "bun:test";
import { fixture } from "#BuildFixture";

type Trial = Effect.Success<typeof fixture>;
const unrelatedEdit = Effect.fn("oxlint.unrelatedMutation")(function* ({ fs, root, run }: Trial) {
  const original = yield* run("build");
  yield* fs.writeFileString(`${root}/unrelated.ts`, "export const unrelated = 1;");
  const unrelated = yield* run("verify");
  expect(original.cargo.addonFresh).toBe(false);
  expect(unrelated.cargo).toEqual({ addonFresh: true, rebuilt: 0 });
  expect(unrelated.binary).toBe(original.binary);
  return original;
});

const wrapper = Effect.fn("oxlint.wrapperMutation")(function* (trial: Trial) {
  const original = yield* unrelatedEdit(trial);
  yield* trial.editWrapper;
  const changed = yield* trial.run("verify");
  expect(changed.cargo).toEqual({ addonFresh: true, rebuilt: 0 });
  expect(changed.binary).toBe(original.binary);
  return changed.binary;
});

const native = Effect.fn("oxlint.nativeMutation")(function* ({ fs, run, src }: Trial) {
  const file = `${src}/native.rs`;
  const original = yield* fs.readFileString(file);
  // Alter both emitted code and declaration documentation. A comment
  // alone can change the declaration while leaving machine code identical.
  const changed = original
    .replace("/// Lint `sourceText`", "/// Mutation control. Lint `sourceText`")
    .replace("invalid Oxlint config:", "invalid mutated Oxlint config:");
  expect(changed).toContain("invalid mutated Oxlint config:");
  yield* fs.writeFileString(file, changed);
  const result = yield* run("build");
  expect(result.cargo.addonFresh).toBe(false);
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
      const qualified = yield* trial.run("qualify");
      expect(qualified.cargo).toEqual({ addonFresh: true, rebuilt: 0 });
      expect(qualified.comparison?.cargo.addonFresh).toBe(false);
      expect(qualified.comparison?.interfaces).toBe(changed.interfaces);
      expect(qualified.comparison?.binary).toBe(changed.binary);
      expect(qualified.installedDiagnostics).toBe(qualified.comparison?.diagnostics);
    }).pipe(Effect.scoped),
);
