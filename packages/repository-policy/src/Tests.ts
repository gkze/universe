import { Effect, FileSystem, Path } from "effect";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { unitsOf } from "#Units";

// Only the editor fixtures require Neovim's API and installed plugins.
const luaRunner = (file: string) => (file.endsWith("_nvim_test.lua") ? "nvim" : "luajit");

export const lua = Effect.fn("policy.lua")(function* (files: readonly string[]) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const lu = (yield* Run.text(
    ChildProcess.make("mise", ["where", "http:luaunit"], { extendEnv: true, stdin: "ignore" }),
    { trim: false },
  )).trim();
  yield* Effect.forEach(
    unitsOf(files),
    (unit) =>
      Effect.gen(function* () {
        const dir = path.join(unit, "tests");
        if (!(yield* fs.exists(dir))) return;

        const tests = (yield* fs.readDirectory(dir))
          .filter((name) => name.endsWith("_test.lua"))
          .toSorted();
        yield* Effect.forEach(
          tests,
          (name) => {
            const file = path.join(dir, name);
            const runner = luaRunner(name);
            return Run.terminal(
              runner === "nvim" ? [runner, "--clean", "-i", "NONE", "-l", file] : [runner, file],
              {
                env: { LUA_PATH: `${unit}/lib/?.lua;${lu}/?.lua;;` },
              },
            );
          },
          { discard: true },
        );
      }),
    { discard: true },
  );
});

/** Fast local feedback. The full suite covers reverse dependencies before push. */
const nodeOnlyUnits = new Set(["packages/oxlint-plugin-universe", "packages/skills"]);

export const affected = Effect.fn("policy.affected")(function* (files: readonly string[]) {
  const fs = yield* FileSystem.FileSystem;
  const roots = yield* Effect.filter(unitsOf(files), (unit) =>
    nodeOnlyUnits.has(unit) ? Effect.succeed(false) : fs.exists(`${unit}/package.json`),
  );
  const targets = roots.map((unit) => `./${unit}/src/`);
  if (targets.length > 0) yield* Run.terminal(["bun", "test", ...targets]);
});
