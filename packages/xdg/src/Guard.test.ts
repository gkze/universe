import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path, Result } from "effect";
import { check, deployed, guards, listed, run, strays } from "#Guard";
import { describe, expect, test } from "bun:test";
import { ScriptedSpawner } from "effected/commands/ScriptedSpawner";

describe("listed", () => {
  test("collects the names of every var with the prefix", () => {
    expect(
      listed(
        { home_allow_ssh: ".ssh", home_allow_xdg: ".zshenv  .config", bin_allow_shell: "mise" },
        "home_allow_",
      ),
    ).toEqual([".ssh", ".zshenv", ".config"]);
  });

  test("skips a var that isn't text", () => {
    expect(listed({ bin_allow_count: 3 }, "bin_allow_")).toEqual([]);
  });
});

describe("deployed", () => {
  test("names the entry a target is, or is inside", () => {
    expect(
      deployed(["/home/.zshenv", "/home/.config/git/config", "/elsewhere/.npmrc"], "/home"),
    ).toEqual([".zshenv", ".config"]);
  });

  test("ignores a directory that only shares the prefix", () => {
    expect(deployed(["/home/.local/binary/tool"], "/home/.local/bin")).toEqual([]);
  });

  test("normalizes trailing slashes on dir and repeated slashes in targets", () => {
    expect(deployed(["/home/.zshenv", "/home//.config/git/config", "/home/"], "/home/")).toEqual([
      ".zshenv",
      ".config",
    ]);
  });
});

describe("strays", () => {
  const [home, bin] = guards;

  test("distinguishes declarations from visible and hidden strays", () => {
    const entries = [".listed", ".other", "listed", "other"];
    const declared = new Set([".listed", "listed"]);
    expect(strays(home, entries, declared)).toEqual([".other"]);
    expect(strays(bin, entries, declared)).toEqual([".other", "other"]);
  });

  test("counts only hidden entries in $HOME", () => {
    expect(strays(home, ["Documents", ".npm", ".ssh"], new Set([".ssh"]))).toEqual([".npm"]);
  });

  test("counts every entry in ~/.local/bin, sorted", () => {
    expect(strays(bin, ["up", "mise", "browse"], new Set(["mise"]))).toEqual(["browse", "up"]);
  });
});

describe("check", () => {
  Testing.effect("reports what neither a var nor a dotfile declares", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* Testing.temporaryDirectory;
      yield* Effect.forEach(
        [".zshenv", ".npmrc", ".local/bin/mise", ".local/bin/rex", ".local/bin/stray"],
        (file) => Testing.writeFile(path.join(home, file), ""),
      );
      yield* fs.makeDirectory(path.join(home, "Documents"));
      expect(
        yield* check({
          home,
          vars: { home_allow_xdg: ".local", bin_allow_shell: "mise" },
          targets: [path.join(home, ".zshenv"), path.join(home, ".local/bin/rex")],
        }),
      ).toEqual([
        { label: "$HOME", strays: [".npmrc"] },
        { label: "~/.local/bin", strays: ["stray"] },
      ]);
    }),
  );

  Testing.effect("treats a missing directory as clean", () =>
    Effect.gen(function* () {
      const home = yield* Testing.temporaryDirectory;
      expect(yield* check({ home, vars: {}, targets: [] })).toEqual([
        { label: "$HOME", strays: [] },
        { label: "~/.local/bin", strays: [] },
      ]);
    }),
  );

  Testing.effect("handles trailing slashes on home", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const home = yield* Testing.temporaryDirectory;
      yield* Effect.forEach([".zshenv", ".local/bin/rex"], (file) =>
        Testing.writeFile(path.join(home, file), ""),
      );
      expect(
        yield* check({
          home: `${home}/`,
          vars: { home_allow_xdg: ".local" },
          targets: [`${home}/.zshenv`, `${home}//.local/bin/rex`],
        }),
      ).toEqual([
        { label: "$HOME", strays: [] },
        { label: "~/.local/bin", strays: [] },
      ]);
    }),
  );

  Testing.effect("fails when a guarded path is not a directory instead of reporting clean", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const home = yield* Testing.temporaryDirectory;
      yield* Testing.writeFile(path.join(home, ".local/bin"), "not a directory");

      const outcome = yield* Effect.result(check({ home, vars: {}, targets: [] }));

      expect(Result.isFailure(outcome)).toBe(true);
    }),
  );
});

describe("run", () => {
  Testing.effect("checks mise declarations in a home containing literal replacement tokens", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const home = path.join(yield* Testing.temporaryDirectory, "home-$&");
      yield* Effect.forEach(
        [".zshenv", ".npmrc", ".local/bin/mise", ".local/bin/rex", ".local/bin/stray"],
        (file) => Testing.writeFile(path.join(home, file), ""),
      );

      const spawner = ScriptedSpawner.make((_command, args) => {
        if (args[0] === "vars") {
          return { stdout: JSON.stringify({ home_allow_xdg: ".local", bin_allow_shell: "mise" }) };
        }
        return {
          stdout: JSON.stringify({
            files: [{ target: "~/.zshenv" }, { target: "~/.local/bin/rex" }],
          }),
        };
      });

      const results = yield* run(home).pipe(Effect.provide(spawner.layer));
      const calls = spawner.spawns;

      expect(results).toEqual([
        { label: "$HOME", strays: [".npmrc"] },
        { label: "~/.local/bin", strays: ["stray"] },
      ]);
      expect(
        calls.map((call) => ({ argv: [call.command, ...call.args], cwd: call.options.cwd })),
      ).toEqual([
        { argv: ["mise", "vars", "--json"], cwd: home },
        { argv: ["mise", "dotfiles", "status", "--json", "--verbose"], cwd: home },
      ]);
    }),
  );
});
