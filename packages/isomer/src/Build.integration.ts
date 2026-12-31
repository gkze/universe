/**
 * Check Build against isolated Cargo and Blood invocations. Compare the
 * products and both Effect modules byte for byte so the qualification task
 * can detect an incorrect cache hit or an unnecessary activation.
 */
import * as Testing from "effected/bun/testing";
import { Effect, Equal, FileSystem, Schema } from "effect";
import { dependencies, products, reference } from "#BuildReference";
import { overlapping, services } from "#BuildMeasurement";
import { AtomicFile } from "effected/files/AtomicFile";
import type { Reference } from "#BuildReference";
import { buildGoal } from "#Build";
import { expect } from "bun:test";

const checkOwner = (item: Effect.Success<ReturnType<typeof overlapping>>): void => {
  const owned = Number(!item.cargoShared);
  expect(item).toMatchObject({
    activated: false,
    emitterFresh: false,
    nativeLaunches: { cargoBuild: owned, cargoClean: owned },
    libraryReused: true,
    engineReused: true,
  });
  expect(item.cargoRebuilt > 0).toBe(!item.cargoShared);
};

// Removing the emitter receipt forces a real rebuild. Both callers must
// observe its result, even when only the first caller invoked Cargo.
const concurrent = Effect.fn(function* (build: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.remove(`${build}/candidate/receipt`);
  yield* fs.remove(`${build}/blood-effect.receipt`);
  const pair = yield* Effect.all([overlapping("never"), overlapping("never")], { concurrency: 2 });
  expect(pair.filter((item) => item.cargoShared)).toHaveLength(1);
  for (const item of pair) {
    checkOwner(item);
  }
  const mixed = yield* Effect.all([overlapping("never"), overlapping("always")], {
    concurrency: 2,
  });
  expect(mixed.some((item) => item.cargoShared)).toBe(false);
  expect(mixed.map((item) => item.nativeLaunches.cargoBuild)).toEqual([1, 1]);
});

const goal = { target: "build", fresh: false, check: true } as const;

const rebuilt = {
  bloodRestored: false,
  bloodReused: false,
  libraryReused: false,
  engineReused: false,
  importsReused: [],
  nativeLaunches: { cargoBuild: 1, bloodBuild: 2, bloodFetch: 0, imports: services.length },
  bindingLaunches: { engine: 1, clang: 1, observe: 0, direct: 2, worker: 0 },
};

const checkSlot = Effect.fn(function* (build: string) {
  const fs = yield* FileSystem.FileSystem;
  const current = yield* fs.readLink(`${build}/current`);
  const proofs = Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
  const saved = yield* proofs(yield* fs.readFileString(`${build}/${current}.receipt`));
  const candidate = yield* proofs(yield* fs.readFileString(`${build}/candidate/receipt`));
  expect(saved.slice(1)).toEqual([...candidate]);
  const other = current === "a" ? "b" : "a";
  expect(yield* fs.exists(`${build}/${other}.receipt`)).toBe(false);
});

const damage = (file: string, contents: string) =>
  AtomicFile.write(file, contents, { links: "replace" });

const recoverInterrupted = Effect.fn(function* (build: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* damage(`${build}/unconfirmed`, "abandoned");
  yield* Effect.forEach(["a", "b"], (name) => damage(`${build}/${name}.receipt`, "abandoned"));
  expect(yield* buildGoal(goal)).toMatchObject({
    activated: false,
    ...rebuilt,
    mode: "bootstrap",
    cargoShared: false,
    emitterFresh: false,
    tursoFresh: false,
  });
  expect(yield* fs.exists(`${build}/unconfirmed`)).toBe(false);
  yield* checkSlot(build);
});

const restored = { libraryReused: true, engineReused: true, bloodRestored: true };
const inspect = Effect.fn(function* ({ build, active, run }: Reference, expected: typeof restored) {
  expect(yield* buildGoal(goal)).toMatchObject({
    activated: false,
    ...expected,
    nativeLaunches: {
      bloodFetch: 1,
      bloodBuild: Number(!expected.libraryReused) + Number(!expected.engineReused),
    },
    bloodReused: expected.libraryReused && expected.engineReused,
  });
  for (const name of ["engine", "isomer.h", "isomer.dylib"]) {
    yield* run("cmp", [`${build}/candidate/${name}`, `${active}/${name}`]);
  }
});

// Hold a second link so the filesystem cannot recycle an inode.
const retained = Effect.fn(function* ({ build, temp }: Reference, name: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = `${build}/candidate/${name}`;
  const link = `${yield* fs.makeTempDirectoryScoped({ directory: temp })}/${name}`;
  yield* fs.link(path, link);
  const original = (yield* fs.stat(link)).ino;
  return fs.stat(path).pipe(Effect.map(({ ino }) => Equal.equals(ino, original)));
});

const recoverHeader = Effect.fn(function* (control: Reference) {
  const fs = yield* FileSystem.FileSystem;
  const candidate = `${control.build}/candidate`;
  const unchanged = yield* retained(control, "engine");
  const library = yield* retained(control, "isomer.dylib");
  yield* fs.remove(`${candidate}/isomer.h`);
  yield* inspect(control, restored);
  expect(yield* unchanged).toBe(true);
  expect(yield* library).toBe(false);
});

const recoverEngine = Effect.fn(function* (control: Reference) {
  const fs = yield* FileSystem.FileSystem;
  const engine = `${control.build}/candidate/engine`;
  const sentinel = `${control.temp}/sentinel`;
  yield* fs.writeFileString(sentinel, "untouched");
  yield* fs.remove(engine);
  yield* fs.symlink(sentinel, engine);
  yield* inspect(control, restored);
  expect(yield* fs.readFileString(sentinel)).toBe("untouched");
  expect((yield* fs.lstat(engine)).type).toBe("File");
});

const recoverProducts = Effect.fn(function* (control: Reference) {
  const fs = yield* FileSystem.FileSystem;
  const candidate = `${control.build}/candidate`;
  const ownerOnly = 0o600;
  yield* recoverHeader(control);
  const unchanged = yield* retained(control, "isomer.dylib");
  yield* recoverEngine(control);
  yield* fs.chmod(`${candidate}/engine`, ownerOnly);
  yield* inspect(control, restored);
  expect(yield* unchanged).toBe(true);
});

// A receipt can vouch for just one saved group. Leave the active products
// alone and corrupt only the evidence. The next successful build repairs it.
const savedGroups = Effect.fn(function* ({ build }: Reference) {
  const fs = yield* FileSystem.FileSystem;
  const active = yield* fs.readLink(`${build}/current`);
  const spare = active === "a" ? "b" : "a";
  yield* fs.remove(`${build}/${spare}.receipt`, { force: true });
  const file = `${build}/${active}.receipt`;
  const saved = yield* fs.readFileString(file);
  const decodeReceipt = Schema.decodeEffect(
    Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String, Schema.String])),
  );
  const [key, library, engine] = yield* decodeReceipt(saved);
  return { file, saved, key, library, engine };
});

// Retire only the qualified database. The parent may contain unrelated data.
const cold = Effect.fn(function* ({ build, temp }: Reference, key: string) {
  const fs = yield* FileSystem.FileSystem;
  expect(key).toMatch(/^[a-f0-9]{64}$/u);
  const root = `${build}/compiler`;
  expect((yield* fs.lstat(root)).type).toBe("Directory");
  const path = `${root}/${key}`;
  if (yield* fs.exists(path)) {
    expect((yield* fs.lstat(path)).type).toBe("Directory");
    yield* fs.rename(path, `${yield* fs.makeTempDirectoryScoped({ directory: temp })}/prior`);
  }
});

const repairGroups = Effect.fn(function* (control: Reference) {
  const fs = yield* FileSystem.FileSystem;
  const { file, saved, key, library, engine } = yield* savedGroups(control);
  for (const [receipt, expected] of [
    [[key, "", engine], { ...restored, libraryReused: false }],
    [[key, library, ""], { ...restored, engineReused: false }],
  ] as const) {
    // A revert may need to compile just the engine in an empty database.
    yield* cold(control, key);
    yield* damage(file, JSON.stringify(receipt));
    yield* fs.remove(`${control.build}/candidate/receipt`);
    yield* inspect(control, expected);
    expect(yield* fs.readFileString(file)).toBe(saved);
  }
});

const recoverRoots = Effect.fn(function* (build: string) {
  // Losing one root's proof must force only that crate. The unchanged
  // archive should stop propagation before either Blood build.
  const fs = yield* FileSystem.FileSystem;
  for (const root of ["blood-effect", "isomer-turso"]) {
    yield* fs.remove(`${build}/${root}.receipt`);
    expect(yield* buildGoal(goal)).toMatchObject({
      activated: false,
      bloodReused: true,
      emitterFresh: root !== "blood-effect",
      tursoFresh: root !== "isomer-turso",
    });
  }
});

const recoverProofs = Effect.fn(function* (control: Reference) {
  const fs = yield* FileSystem.FileSystem;
  const receipt = `${control.build}/candidate/receipt`;
  const unchanged = yield* retained(control, "engine");
  const alias = `${control.temp}/valid-proof`;
  yield* fs.rename(receipt, alias);
  yield* fs.symlink(alias, receipt);
  yield* inspect(control, restored);
  yield* damage(receipt, "incomplete");
  yield* inspect(control, restored);
  expect(yield* unchanged).toBe(true);
});

// Damage the middle service's proof without changing either neighbour.
// A missing receipt must restore all proofs even if no output changed.
const recoverImports = Effect.fn(function* ({ build }: Reference) {
  const fs = yield* FileSystem.FileSystem;
  const file = `${build}/candidate/imports`;
  const decodeProofs = Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
  const original = yield* fs.readFileString(file);
  const damaged = (yield* decodeProofs(original)).map((item, index) => (index === 1 ? "" : item));
  yield* damage(file, JSON.stringify(damaged));
  expect(yield* buildGoal(goal)).toMatchObject({
    importsReused: services.filter((name) => name !== "DeclarationHost"),
    nativeLaunches: { imports: 1 },
    bloodReused: true,
  });
  expect(yield* fs.readFileString(file)).toBe(original);
  yield* fs.remove(file);
  expect(yield* buildGoal(goal)).toMatchObject({ importsReused: [], bloodReused: true });
});

// Exercise both production writes and the fault injection itself. A stale
// link at any one of these names must leave its external target untouched.
const recoverLinks = Effect.fn(function* ({ build }: Reference) {
  const fs = yield* FileSystem.FileSystem;
  const sentinel = `${yield* Testing.temporaryDirectory}/sentinel`;
  yield* fs.copyFile(`${build}/binding-seed`, sentinel);
  for (const file of ["binding-seed", "request", "a.receipt", "b.receipt"]) {
    yield* fs.remove(`${build}/${file}`, { force: true });
    yield* fs.symlink(sentinel, `${build}/${file}`);
  }
  yield* recoverInterrupted(build);
  expect(yield* fs.readFileString(sentinel)).toBe(
    yield* fs.readFileString(`${build}/binding-seed`),
  );
  expect((yield* fs.lstat(`${build}/binding-seed`)).type).toBe("File");
  expect((yield* fs.lstat(`${build}/request`)).type).toBe("File");
});

const recovery = Effect.fn(function* (control: Reference) {
  yield* concurrent(control.build);
  yield* recoverRoots(control.build);
  yield* recoverProducts(control);
  yield* recoverImports(control);
  yield* recoverProofs(control);
  yield* repairGroups(control);
  yield* recoverLinks(control);
});

Testing.effect("a warm build matches independently rebuilt products without activation", () =>
  Effect.gen(function* () {
    expect(yield* buildGoal({ ...goal, fresh: true })).toMatchObject(rebuilt);
    const control = yield* reference;
    yield* recovery(control);
    const result = yield* buildGoal(goal);
    expect("excludedTests" in result ? result.excludedTests : 0).toBeGreaterThan(0);
    expect(result).toMatchObject({
      activated: false,
      bloodReused: true,
      importsReused: services,
      nativeLaunches: { cargoBuild: 1, cargoClean: 0, imports: 0, bloodBuild: 0, bloodFetch: 1 },
      cargoRebuilt: 0,
      bindingLaunches: { engine: 1, clang: 1, observe: 1, direct: 0, worker: 0 },
      cargoShared: false,
      emitterFresh: true,
      tursoFresh: true,
      mode: "incremental",
      projections: [
        { kind: "service", reused: true, written: false },
        { kind: "schema", reused: true, written: false },
      ],
    });
    yield* dependencies(control);
    yield* products(control);
  }).pipe(Effect.scoped),
);
