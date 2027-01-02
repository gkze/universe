import * as Testing from "effected/bun/testing";
import { Effect, FileSystem } from "effect";
import { accept, manifests, prepare } from "#Inputs";
import { cachePath, filePath } from "#Native";
import { closure, stageDependencies } from "#Closure";
import { ScriptedSpawner } from "effected/commands/ScriptedSpawner";
import { expect } from "bun:test";

const pin = {
  name: "external",
  version: "0.1.0",
  rev: "b".repeat(40),
  hash: `blake3:${"a".repeat(64)}`,
  path: filePath.make("pkg/sample"),
};
const key = pin.hash.slice("blake3:".length);
const mount = `.blood/cache/v1/pkgs/${key}`;
const local = (name: string, deps: readonly string[]) => ({
  name,
  ok: true,
  version: "1",
  command: "info",
  cached: false,
  test_only: false,
  source: { kind: "workspace", path: `packages/${name}` },
  src: "src",
  deps,
});
const external = {
  ...local(pin.name, []),
  version: pin.version,
  source: {
    kind: "git",
    url: "https://example.org/sample.git",
    path: pin.path,
    commit: pin.rev,
    hash: pin.hash,
  },
  cached: true,
  cache_path: mount,
};
const reports = [
  { ...local("openapiblood", ["first", "second"]), entry: "openapiblood.main" },
  local("first", ["external"]),
  local("second", ["external"]),
  external,
  local("unrelated", []),
];
const script = (deps: readonly (typeof pin)[]) =>
  ScriptedSpawner.make((command, args) => {
    if (args[0] === "--version" || args[0] === "--show-sdk-build-version")
      return { stdout: command };

    expect(command).toBe("blood");
    if (args[1] === "info") {
      expect(args).toContain("--frozen");
      return { stdout: JSON.stringify(reports.find(({ name }) => name === args[2])) };
    }
    expect(args).toContain("--offline");
    if (args[1] === "lock") return {};

    expect(args).toContain("--frozen");
    const answer = { ok: true, command: "fetch", frozen: true, deps, count: deps.length };
    return { stdout: JSON.stringify(answer) };
  });
const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const workspace = yield* Testing.temporaryDirectory;
  const destination = yield* Testing.temporaryDirectory;
  yield* fs.makeDirectory(`${workspace}/${mount}`, { recursive: true });
  yield* fs.writeFileString(`${workspace}/${mount}/source.blood`, "exact");
  yield* fs.writeFileString(`${workspace}/package.lock`, "original");
  const records = yield* closure(workspace, ["openapiblood"]);
  return { workspace, destination, fs, records };
});
Testing.effect("stages each reachable Blood pin once and resolves only offline", () => {
  const spawner = script([pin]);
  return Effect.gen(function* () {
    const { workspace, destination, fs, records } = yield* fixture;
    expect(records.map(({ name }) => name)).toEqual([
      "openapiblood",
      "first",
      "second",
      "external",
    ]);
    const cacheDir = yield* Testing.temporaryDirectory;
    const deps = yield* stageDependencies(workspace, { destination, cacheDir }, records);
    expect(deps).toEqual([pin]);
    expect(yield* fs.readFileString(`${cacheDir}/v1/pkgs/${key}/source.blood`)).toBe("exact");
    expect(yield* fs.readFileString(`${workspace}/package.lock`)).toBe("original");
    expect(spawner.spawns).toHaveLength(6);
  }).pipe(Effect.provide(spawner.layer));
});
for (const [reason, deps] of Object.entries({
  "missing dependency": [],
  "unexpected package": [{ ...pin, name: "surprise" }],
  "modified hash": [{ ...pin, hash: `blake3:${"e".repeat(64)}` }],
  "different commit": [{ ...pin, rev: "d".repeat(40) }],
  "duplicate pin": [pin, pin],
}))
  Testing.effect(`rejects an isolated Blood lock with ${reason}`, () =>
    Effect.gen(function* () {
      const { workspace, destination, records } = yield* fixture;
      const failed = yield* Effect.flip(stageDependencies(workspace, destination, records));
      expect(failed).toMatchObject({ _tag: "InvalidGraph" });
    }).pipe(Effect.provide(script(deps).layer)),
  );

Testing.effect("a substituted cache path cannot select files outside the locked mount", () =>
  Effect.gen(function* () {
    const { workspace, destination, records } = yield* fixture;
    const dependency =
      records.find(({ cached }) => cached) ??
      (yield* Effect.die("Fixture omitted the locked dependency"));
    const edited = [{ ...dependency, cache_path: cachePath.make(dependency.source.path) }];
    const failed = yield* Effect.flip(stageDependencies(workspace, destination, edited));
    expect(failed).toMatchObject({ _tag: "InvalidGraph" });
  }).pipe(Effect.provide(script([pin]).layer)),
);

Testing.effect("synchronizing a fresh compiler head cannot change the verified lock", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const workspace = yield* Testing.temporaryDirectory;
    yield* fs.writeFileString(`${workspace}/package.lock`, "original");
    const database = ["--db", `${workspace}/db`];
    const sync = accept(
      workspace,
      (cwd, args) => {
        expect(args).toEqual(["check", ...database]);
        return fs
          .writeFileString(`${cwd}/package.lock`, "changed")
          .pipe(Effect.as(""), Effect.orDie);
      },
      database,
    );
    const failed = yield* Effect.flip(sync);
    expect(failed).toMatchObject({ _tag: "InvalidGraph" });
  }),
);

Testing.effect("the generator snapshots transitive sources and excludes unrelated packages", () =>
  Effect.gen(function* () {
    const { workspace, fs } = yield* fixture;
    const recipe = `${workspace}/Recipe.ts`;
    yield* fs.writeFileString(recipe, "export const generator = true;");
    const edit = (name: string, body: string) =>
      fs.writeFileString(`${workspace}/packages/${name}/src/lib.blood`, body);
    for (const { name, source } of reports)
      if (source.kind === "workspace") {
        yield* fs.makeDirectory(`${workspace}/${source.path}/src`, { recursive: true });
        yield* fs.writeFileString(`${workspace}/${source.path}/package.blood`, name);
        yield* edit(name, "before");
      }

    const initial = yield* prepare(workspace, recipe);
    yield* fs.writeFileString(`${workspace}/workspace.blood`, "Workspace { members: [] }");
    const original = yield* manifests(workspace);
    expect(initial.settings["workspace.blood"]).not.toBe(original["workspace.blood"]);
    expect(initial.inputs["workspace.blood"]).toBe(initial.settings["workspace.blood"]);
    expect(initial.inputs["package.lock"]).toBe(initial.settings["package.lock"]);
    yield* edit("unrelated", "after");
    const stable = yield* prepare(workspace, recipe);
    expect(stable.inputs).toEqual(initial.inputs);
    expect(stable.context).toBe(initial.context);
    yield* edit("first", "after");
    const changed = yield* prepare(workspace, recipe);
    expect(changed.inputs).not.toEqual(initial.inputs);
    expect(changed.context).toBe(initial.context);
  }).pipe(Effect.provide(script([pin]).layer)),
);
