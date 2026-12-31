/**
 * Measure required edits and reverts through the Isomer CLI. Each arm
 * changes the private engine source twice and checks both activations
 * against independent Blood products before reporting the process costs.
 */
import * as Testing from "effected/bun/testing";
import { Config, Console, Effect, FileSystem, Path, Schema } from "effect";
import { checkWork, timed, untimed } from "#BuildMeasurement";
import { compileBlood, nativeProducts } from "#BuildReference";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { expect } from "bun:test";

const project = "packages/isomer";
const initial = 2;
const edited = 3;
const alternate = 4;
const ending = (status: number) => `\n        ${status}\n    }\n}\n`;
const pairs = Config.schema(Schema.Literals(["15", "31"]), "ISOMER_TRANSITION_PAIRS").pipe(
  Config.withDefault("15"),
);
const workload = Config.schema(
  Schema.Literals(["recurring", "novel"]),
  "ISOMER_TRANSITION_CASE",
).pipe(Config.withDefault("recurring"));

const member = Schema.String.check(Schema.isPattern(/^packages\/[\w-]+$/u));
const workspaceMembers = Schema.Struct({
  workspace: Schema.Struct({
    members: Schema.Array(member),
  }),
});
const crates = Effect.fn(function* (manifest: string) {
  const text = yield* (yield* FileSystem.FileSystem).readFileString(manifest);
  const parsed = yield* Effect.try(() => Bun.TOML.parse(text));
  const workspace = yield* Schema.decodeUnknownEffect(workspaceMembers)(parsed);
  return workspace.workspace.members;
});

const copyMember = Effect.fn(function* (source: string, target: string) {
  const fs = yield* FileSystem.FileSystem;
  const manifests = yield* Effect.filter(["Cargo.toml", "package.blood"], (file) =>
    fs.exists(`${source}/${file}`),
  );
  yield* fs.makeDirectory(target, { recursive: true });
  yield* Effect.forEach(manifests, (file) => fs.copyFile(`${source}/${file}`, `${target}/${file}`));
  yield* fs.copy(`${source}/src`, `${target}/src`);
  if (yield* fs.exists(`${source}/build.rs`)) {
    yield* fs.copyFile(`${source}/build.rs`, `${target}/build.rs`);
  }
});

const copyMembers = Effect.fn(function* (checkout: string, cwd: string) {
  const fs = yield* FileSystem.FileSystem;
  const rust = yield* crates(`${checkout}/Cargo.toml`);
  const blood = yield* Effect.filter(yield* fs.readDirectory(`${checkout}/packages`), (name) =>
    fs.exists(`${checkout}/packages/${name}/package.blood`),
  );
  yield* Effect.forEach(new Set([...rust, ...blood.map((name) => `packages/${name}`)]), (name) =>
    copyMember(`${checkout}/${name}`, `${cwd}/${name}`),
  );
});

// Copy the working tree, including uncommitted inputs. Resolve installed
// Bun dependencies and trusted mise configuration through the parent.
const snapshot = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const checkout = (yield* Path.Path).resolve(import.meta.dir, "../../..");
  const directory = `${checkout}/${project}/.build`;
  yield* fs.makeDirectory(directory, { recursive: true });
  const temp = yield* fs.makeTempDirectoryScoped({ directory, prefix: "transitions-" });
  const cwd = yield* fs.realPath(temp);
  yield* copyMembers(checkout, cwd);
  const files = [
    "Cargo.toml",
    "Cargo.lock",
    "workspace.blood",
    "package.lock",
    `${project}/package.json`,
    `${project}/Isomer.ts`,
  ];
  yield* Effect.forEach(files, (name) => fs.copyFile(`${checkout}/${name}`, `${cwd}/${name}`));
  return cwd;
});

const workspace = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const cwd = yield* snapshot;
  const main = `${cwd}/${project}/src/main.blood`;
  expect(yield* fs.realPath(main)).toBe(main);
  const original = yield* fs.readFileString(main);
  expect(original).toEndWith(ending(initial));
  const body = original.slice(0, -ending(initial).length);
  const write = (status: number, suffix = "") =>
    fs.writeFileString(main, body + ending(status) + suffix);
  const command = (program: string, args: readonly string[]) =>
    ChildProcess.make(program, args, {
      cwd,
      env: { LC_ALL: "C", MACOSX_DEPLOYMENT_TARGET: "15.0", SOURCE_DATE_EPOCH: "0" },
      extendEnv: true,
      stdin: "ignore",
    });
  return { cwd, active: `${cwd}/${project}/.build/current`, command, write };
});

type Workspace = Effect.Success<typeof workspace>;

// The cold bootstrap supplies the fixed Rust archive. Build the Blood
// library, header, and executable in a new database for each source state.
const reference = Effect.fn(function* (
  { active, command, write, cwd }: Workspace,
  status: number,
  suffix?: string,
) {
  yield* write(status, suffix);
  const directory = yield* Testing.temporaryDirectory;
  yield* compileBlood(directory, cwd);
  expect(yield* Run.exitCode(command(`${directory}/engine`, ["unknown"]))).toBe(status);
  const fs = yield* FileSystem.FileSystem;
  const verify = Effect.gen(function* () {
    for (const name of nativeProducts) {
      const clean = `${directory}/${name}`;
      const actual = `${active}/${name}`;
      yield* Run.text(command("cmp", [clean, actual]));
      expect((yield* fs.lstat(actual)).mode).toBe((yield* fs.lstat(clean)).mode);
    }
    expect(yield* Run.exitCode(command(`${active}/engine`, ["unknown"]))).toBe(status);
  });
  return { directory, status, verify };
});

type Reference = Effect.Success<ReturnType<typeof reference>>;

const differences = ({ command }: Workspace, before: Reference, after: Reference) =>
  Effect.filter(nativeProducts, (name) =>
    Effect.gen(function* () {
      const files = [`${before.directory}/${name}`, `${after.directory}/${name}`];
      const code = yield* Run.exitCode(command("cmp", ["-s", ...files]));
      expect([0, 1]).toContain(code);
      return code === 1;
    }),
  );

const warm = Effect.fn(function* (trial: Workspace, revert: Reference) {
  expect(yield* untimed(trial, false)).toMatchObject({
    activated: false,
    bloodRestored: false,
    bloodReused: true,
    libraryReused: true,
    engineReused: true,
  });
  yield* revert.verify;
});

const prepare = Effect.gen(function* () {
  const trial = yield* workspace;
  const scenario = yield* workload;
  expect(yield* untimed(trial, true)).toMatchObject({
    activated: true,
    bloodRestored: false,
    bloodReused: false,
    libraryReused: false,
    engineReused: false,
  });
  const other = scenario === "novel" ? yield* reference(trial, alternate) : undefined;
  const edit = yield* reference(trial, edited);
  const revert = yield* reference(trial, initial);
  const changedProducts = yield* differences(trial, revert, edit);
  expect(changedProducts).toContain("engine");
  yield* warm(trial, revert);
  return { trial, scenario, other, edit, revert, changedProducts };
});

// Both a complete miss and a partial repair must preserve the exact revert.
const missAndRevert = Effect.fn(function* (
  { trial, revert }: Control,
  other: Reference,
  expected: "edit" | "rebuildEngine",
) {
  yield* trial.write(other.status);
  checkWork(yield* untimed(trial, false), false, expected);
  yield* other.verify;
  yield* trial.write(revert.status);
  checkWork(yield* untimed(trial, false), false, "restored");
  yield* revert.verify;
});

type Control = Effect.Success<typeof prepare>;

const measure = Effect.fn(function* (
  { trial, scenario, edit, revert, changedProducts }: Control,
  pair: number,
  fresh: boolean,
) {
  for (const state of [edit, revert]) {
    yield* trial.write(state.status);
    const result = yield* timed(trial, fresh);
    yield* state.verify;
    const restored = !fresh && (state === revert || (pair > 0 && scenario === "recurring"));
    checkWork(result.metrics, fresh, restored ? "restored" : "edit");
    if (pair > 0) {
      const transition = state === edit ? "edit" : "revert";
      yield* Console.log(
        JSON.stringify({ scenario, pair, transition, changedProducts, ...result }),
      );
    }
  }
});

const compare = Effect.fn(function* (control: Control, pair: number) {
  const period = 2;
  const directFirst = pair % period === 1;
  for (const fresh of [directFirst, !directFirst]) {
    const first = pair === 0 && !fresh;
    if (!first && control.other !== undefined) {
      // A third result evicts the edit, leaving both slots populated.
      yield* missAndRevert(control, control.other, "edit");
    }
    yield* measure(control, pair, fresh);
    if (first) {
      // The first restoration must also leave an ordinary warm hit.
      yield* warm(control.trial, control.revert);
    }
  }
});

// Identical bytes in a multiply linked slot still need a new private file.
const detachAlias = Effect.fn(function* (trial: Workspace, edit: Reference, path: string) {
  const fs = yield* FileSystem.FileSystem;
  const alias = `${(yield* Path.Path).dirname(trial.active)}/held`;
  yield* fs.link(path, alias);
  yield* trial.write(edit.status);
  checkWork(yield* untimed(trial, false), false, "restored");
  yield* edit.verify;
  expect((yield* fs.stat(path)).ino).not.toEqual((yield* fs.stat(alias)).ino);
});

// After timing, substitute a valid executable from the wrong source state.
// The saved header and library still match. Verify that only the engine
// recompiles and activation waits for the complete checked set.
const wrongEngine = Effect.fn(function* (control: Control) {
  const { trial, edit } = control;
  const fs = yield* FileSystem.FileSystem;
  const slot = yield* Schema.decodeUnknownEffect(Schema.Literals(["a", "b"]))(
    yield* fs.readLink(trial.active),
  );
  const path = `${(yield* Path.Path).dirname(trial.active)}/${slot === "a" ? "b" : "a"}/engine`;
  expect(yield* Run.exitCode(trial.command(path, ["unknown"]))).toBe(edit.status);
  yield* fs.copyFile(`${trial.active}/engine`, path);
  const prior = yield* fs.stat(`${trial.active}/engine`);
  yield* missAndRevert(control, edit, "rebuildEngine");
  expect((yield* fs.stat(`${trial.active}/engine`)).ino).toEqual(prior.ino);
  yield* detachAlias(trial, edit, path);
});

// The same entry file also contributes declarations to the library. A
// retained compiler database can report success with the old linked images.
// Alias repair restores the edit without keeping a compiler database.
// Populate both groups before changing only the active declaration.
const declarationChange = Effect.fn(function* ({ trial, edit }: Control) {
  checkWork(yield* untimed(trial, true), true, "warm");
  yield* edit.verify;
  const added = yield* reference(trial, edit.status, "\nfn additional_unit() -> u8 { 0 }\n");
  expect(yield* differences(trial, edit, added)).toEqual(["engine", "isomer.dylib"]);
  checkWork(yield* untimed(trial, false), false, "edit");
  yield* added.verify;
  yield* trial.write(edit.status);
  checkWork(yield* untimed(trial, false), false, "restored");
  yield* edit.verify;
});

Testing.effect("engine edits and reverts match independent products in both modes", () =>
  Effect.gen(function* () {
    const count = Number(yield* pairs);
    const control = yield* prepare;
    // Pair zero warms both modes. Every arm starts and ends at A.
    for (let pair = 0; pair <= count; pair += 1) {
      yield* compare(control, pair);
    }
    yield* wrongEngine(control);
    yield* declarationChange(control);
  }),
);
