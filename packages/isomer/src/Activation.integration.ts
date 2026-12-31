/**
 * Exercise activation in disposable roots: install, zero-mutation repeat,
 * upgrade, rollback, drift refusal, interrupted recovery and collection.
 */
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem } from "effect";
import { activate, activationLayout, collectGarbage, recover, rollback } from "#Activation";
import { expect } from "bun:test";
import { sha256Hex } from "#Digest";

const entries = (...items: readonly (readonly [path: string, content: string])[]) => ({
  entries: items.map(([path, content]) => ({ path, content })),
});
const freshRoot = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
  return { fs, root };
});
const v1 = entries([".zshenv", "v1\n"], [".config/app/one.txt", "one\n"]);
const v2 = entries([".zshenv", "v2\n"], [".config/app/two.txt", "two\n"]);
const probe = entries([".probe", "probe\n"]);
const gen1 = entries(["a", "old\n"], ["shared", "same\n"]);
const gen2 = entries(["shared", "same\n"], ["b", "new\n"]);
const crash1 = entries(["a", "one\n"], ["b", "two\n"]);
const crash2 = entries(["a", "three\n"], ["c", "four\n"]);
const watched = [
  ".zshenv",
  ".config/app/one.txt",
  activationLayout.receiptFile,
  activationLayout.currentLink,
];
const installFresh = Effect.fn("ActivationTest.installFresh")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const first = yield* activate(root, v1);
  expect(first.mutatedCount).toBeGreaterThan(0);
  expect(first.preservedPaths).toEqual([]);
  expect(yield* fs.readFileString(`${root}/.zshenv`)).toBe("v1\n");
  expect((yield* fs.lstat(`${root}/.zshenv`)).type).toBe("SymbolicLink");
  return first;
});
const assertIdempotent = Effect.fn("T.idempotent")(function* (root: string, firstId: string) {
  const fs = yield* FileSystem.FileSystem;
  const before = yield* Effect.forEach(watched, (relative) => fs.lstat(`${root}/${relative}`));
  const second = yield* activate(root, v1);
  expect(second.generationId).toBe(firstId);
  expect(second.mutatedCount).toBe(0);
  const after = yield* Effect.forEach(watched, (relative) => fs.lstat(`${root}/${relative}`));
  expect(after.map((info) => info.ino)).toEqual(before.map((info) => info.ino));
  expect(after.map((info) => info.mtime)).toEqual(before.map((info) => info.mtime));
});
const upgrade = Effect.fn("T.upgrade")(function* (root: string, firstId: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.writeFileString(`${root}/.user-note`, "keep\n");
  const upgraded = yield* activate(root, v2);
  expect(upgraded.generationId).not.toBe(firstId);
  expect(upgraded.mutatedCount).toBeGreaterThan(0);
  expect(upgraded.preservedPaths).toContain(".user-note");
  expect(yield* fs.readFileString(`${root}/.zshenv`)).toBe("v2\n");
  expect(yield* fs.readFileString(`${root}/.user-note`)).toBe("keep\n");
});
const rollbackCheck = Effect.fn("T.rollback")(function* (root: string, firstId: string) {
  const fs = yield* FileSystem.FileSystem;
  const rolled = yield* rollback(root, firstId);
  expect(rolled.generationId).toBe(firstId);
  expect(rolled.mutatedCount).toBeGreaterThan(0);
  expect(yield* fs.readFileString(`${root}/.zshenv`)).toBe("v1\n");
  expect(yield* fs.readFileString(`${root}/.user-note`)).toBe("keep\n");
  expect(yield* fs.exists(`${root}/.config/app/two.txt`)).toBe(false);
});
Testing.effect(
  "activation installs, repeats without mutation, upgrades, rolls back and preserves user data",
  () =>
    Effect.gen(function* () {
      const { root } = yield* freshRoot;
      const first = yield* installFresh(root);
      yield* assertIdempotent(root, first.generationId);
      yield* upgrade(root, first.generationId);
      yield* rollbackCheck(root, first.generationId);
    }),
);
const refuseUserFile = Effect.fn("T.refuseUserFile")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.writeFileString(`${root}/.zshenv`, "user-owned\n");
  const refused = yield* Effect.flip(
    activate(root, { entries: [{ path: ".zshenv", content: "managed\n" }] }),
  );
  expect(refused).toMatchObject({ _tag: "ActivationError", reason: "DriftRefused" });
  expect(refused.paths).toContain(".zshenv");
  expect(yield* fs.readFileString(`${root}/.zshenv`)).toBe("user-owned\n");
  expect(yield* fs.exists(`${root}/${activationLayout.storeDirectory}`)).toBe(false);
});
const refuseDriftedLink = Effect.fn("T.refuseDriftedLink")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* activate(root, entries([".zshenv", "managed\n"]));
  yield* fs.writeFileString(`${root}/user.txt`, "mine\n");
  yield* fs.remove(`${root}/.zshenv`);
  yield* fs.symlink(`${root}/user.txt`, `${root}/.zshenv`);
  const drifted = yield* Effect.flip(activate(root, entries([".zshenv", "next\n"])));
  expect(drifted).toMatchObject({ _tag: "ActivationError", reason: "DriftRefused" });
  expect(yield* fs.readLink(`${root}/.zshenv`)).toBe(`${root}/user.txt`);
  expect(yield* fs.readFileString(`${root}/user.txt`)).toBe("mine\n");
});
Testing.effect("activation refuses unmanaged and drifted user files without mutating", () =>
  Effect.gen(function* () {
    const first = yield* freshRoot;
    yield* refuseUserFile(first.root);
    const second = yield* freshRoot;
    yield* refuseDriftedLink(second.root);
  }),
);
const activateForRecovery = Effect.fn("T.recoveryInstall")(function* (root: string) {
  const installed = yield* activate(root, entries([".zshenv", "v1\n"]));
  return installed.generationId;
});
const recoverStaging = Effect.fn("T.recoverStaging")(function* (root: string, id: string) {
  const fs = yield* FileSystem.FileSystem;
  const staging = `${root}/generations/.staging-interrupted`;
  yield* fs.makeDirectory(staging);
  yield* fs.writeFileString(`${staging}/partial`, "half");
  const first = yield* recover(root);
  expect(first.generationId).toBe(id);
  expect(first.removedStaging).toBe(1);
  expect(yield* fs.exists(staging)).toBe(false);
  expect(yield* fs.readFileString(`${root}/.zshenv`)).toBe("v1\n");
});
const recoverMissingLink = Effect.fn("T.recoverMissing")(function* (root: string, id: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.remove(`${root}/current`);
  yield* fs.makeDirectory(`${root}/generations/.staging-second`);
  const second = yield* recover(root);
  expect(second.generationId).toBe(id);
  expect(second.repaired).toBe(true);
  expect(second.removedStaging).toBe(1);
  expect(yield* fs.readLink(`${root}/current`)).toBe(`generations/${id}`);
  expect(yield* fs.readFileString(`${root}/.zshenv`)).toBe("v1\n");
});
Testing.effect("recovery removes staging leftovers and restores a missing live link", () =>
  Effect.gen(function* () {
    const { root } = yield* freshRoot;
    const id = yield* activateForRecovery(root);
    yield* recoverStaging(root, id);
    yield* recoverMissingLink(root, id);
  }),
);
const seedPinned = Effect.fn("T.seedPinned")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const pinned = yield* activate(root, gen1, { pin: true });
  yield* activate(root, gen2);
  yield* fs.writeFileString(`${root}/.user-note`, "keep\n");
  const store = `${root}/${activationLayout.storeDirectory}`;
  const orphan = sha256Hex("orphan");
  yield* fs.writeFileString(`${store}/${activationLayout.objectPrefix}${orphan}`, "orphan");
  return { pinned, store, orphan };
});
const assertPinnedCollection = Effect.fn("T.pinned")(function* (
  root: string,
  store: string,
  orphan: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const gc = yield* collectGarbage(root);
  expect(gc).toEqual({ collectedCount: 1, retainedCount: 3 });
  expect(yield* fs.exists(`${store}/${activationLayout.objectPrefix}${orphan}`)).toBe(false);
  expect(yield* fs.readFileString(`${root}/.user-note`)).toBe("keep\n");
  expect(yield* fs.readFileString(`${root}/b`)).toBe("new\n");
  expect(yield* fs.exists(`${root}/${activationLayout.currentLink}`)).toBe(true);
});
const collectUnpinned = Effect.fn("T.unpinned")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const unpinned = yield* activate(root, gen1);
  yield* activate(root, gen2);
  const collected = yield* collectGarbage(root);
  expect(collected).toEqual({ collectedCount: 1, retainedCount: 2 });
  expect(yield* fs.exists(`${root}/generations/${unpinned.generationId}`)).toBe(false);
  const refused = yield* Effect.flip(rollback(root, unpinned.generationId));
  expect(refused).toMatchObject({ reason: "GenerationMissing" });
  return unpinned.generationId;
});
Testing.effect(
  "collection keeps active and pinned generations and removes unreferenced payload",
  () =>
    Effect.gen(function* () {
      const first = yield* freshRoot;
      const seeded = yield* seedPinned(first.root);
      yield* assertPinnedCollection(first.root, seeded.store, seeded.orphan);
      const second = yield* freshRoot;
      const unpinned = yield* collectUnpinned(second.root);
      expect(unpinned).toBe(seeded.pinned.generationId);
    }),
);
const expectInvalidRoot = Effect.fn("T.invalidRoot")(function* (root: string) {
  const refused = yield* Effect.flip(activate(root, probe));
  expect(refused).toMatchObject({ reason: "InvalidRoot" });
});
const checkCaseVariant = Effect.fn("T.caseVariant")(function* (sandbox: string) {
  const fs = yield* FileSystem.FileSystem;
  const variant = `${sandbox}/FAKE-HOME`;
  if (yield* fs.exists(variant)) {
    yield* expectInvalidRoot(variant);
  }
});
const checkHomeRefusals = Effect.fn("T.homeRefusals")(function* (sandbox: string, home: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* expectInvalidRoot("/");
  yield* expectInvalidRoot(home);
  yield* expectInvalidRoot(sandbox);
  const alias = `${sandbox}/alias`;
  yield* fs.symlink(home, alias);
  yield* expectInvalidRoot(alias);
});
const checkEmptyHome = Effect.fn("T.emptyHome")(function* (sandbox: string, originalHome: string) {
  Bun.env["HOME"] = "";
  if (originalHome !== "") {
    yield* expectInvalidRoot(originalHome);
  }
  const disposable = `${sandbox}/disposable-empty-home`;
  const installed = yield* activate(disposable, probe);
  expect(installed.mutatedCount).toBeGreaterThan(0);
});
Testing.effect("activation refuses filesystem root, home, ancestors and aliases", () =>
  Effect.gen(function* () {
    const { fs, root: sandbox } = yield* freshRoot;
    const home = `${sandbox}/fake-home`;
    yield* fs.makeDirectory(home);
    const original = Bun.env["HOME"] ?? "";
    Bun.env["HOME"] = home;
    const restore = Effect.sync(() => {
      Bun.env["HOME"] = original;
    });
    yield* checkHomeRefusals(sandbox, home)
      .pipe(Effect.andThen(checkCaseVariant(sandbox)))
      .pipe(Effect.andThen(checkEmptyHome(sandbox, original)))
      .pipe(Effect.ensuring(restore));
  }),
);
Testing.effect("activation refuses foreign current links without a receipt", () =>
  Effect.gen(function* () {
    const { fs, root } = yield* freshRoot;
    const target = `${root}/elsewhere`;
    yield* fs.symlink(target, `${root}/current`);
    const refused = yield* Effect.flip(recover(root));
    expect(refused).toMatchObject({ reason: "DriftRefused" });
    const garbage = yield* Effect.flip(collectGarbage(root));
    expect(garbage).toMatchObject({ reason: "DriftRefused" });
    expect(yield* fs.readLink(`${root}/current`)).toBe(target);
  }),
);
Testing.effect("rollback rejects traversal generation ids before touching files", () =>
  Effect.gen(function* () {
    const { fs, root: sandbox } = yield* freshRoot;
    const root = `${sandbox}/root`;
    yield* fs.makeDirectory(root);
    yield* fs.writeFileString(`${sandbox}/sentinel`, "safe\n");
    const refused = yield* Effect.flip(rollback(root, "../evil"));
    expect(refused).toMatchObject({ reason: "InvalidGeneration" });
    expect(yield* fs.readFileString(`${sandbox}/sentinel`)).toBe("safe\n");
    expect(yield* fs.readDirectory(root)).toEqual([]);
  }),
);
const seedCrash = Effect.fn("T.seedCrash")(function* () {
  const { fs, root } = yield* freshRoot;
  const first = yield* activate(root, crash1);
  const second = yield* activate(root, crash2);
  yield* rollback(root, first.generationId);
  yield* fs.remove(`${root}/current`);
  yield* fs.symlink(`generations/${second.generationId}`, `${root}/current`);
  return { fs, root, secondId: second.generationId };
});
Testing.effect("recovery finishes a crash between switching current and reconciling links", () =>
  Effect.gen(function* () {
    const { fs, root, secondId } = yield* seedCrash();
    const recovery = yield* recover(root);
    expect(recovery.generationId).toBe(secondId);
    expect(recovery.repaired).toBe(true);
    expect(yield* fs.readDirectory(root)).not.toContain("b");
    expect(yield* fs.readFileString(`${root}/c`)).toBe("four\n");
    expect(yield* fs.readFileString(`${root}/a`)).toBe("three\n");
    const receipt = yield* fs.readFileString(`${root}/${activationLayout.receiptFile}`);
    expect(receipt).toContain(`"active":"${secondId}"`);
  }),
);
