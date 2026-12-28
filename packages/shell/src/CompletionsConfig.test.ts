import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path, Result } from "effect";
import { collect, discover, parse } from "#CompletionsConfig";
import { describe, expect, test } from "bun:test";

describe("parse", () => {
  Testing.effect("reads file and run commands, and resolves includes beside the file", () =>
    Effect.gen(function* () {
      const { entries, includes } = yield* parse(
        "/pkg/completions.toml",
        `include = ["../repo/completions.toml"]
[commands.fd]
tool = "fd"
file = "*/autocomplete/_fd"
[commands.gcloud]
tool = "gcloud"
file = "completion.zsh.inc"
bashcompinit = true
[commands.ykman]
run = ["ykman"]
env = { _YKMAN_COMPLETE = "zsh_source" }
[commands.fx]
run = ["fx", "completion", "zsh"]
sourced = true
[bindings]
_toolkit = ["tk"]
`,
        "/config",
      );
      expect(includes).toEqual(["/repo/completions.toml"]);
      expect(entries).toEqual([
        {
          command: "fd",
          source: { _tag: "Shipped", tool: "fd", file: "*/autocomplete/_fd", format: "autoload" },
          declaredIn: "/pkg/completions.toml",
          dir: "/config",
        },
        {
          command: "gcloud",
          source: {
            _tag: "Shipped",
            tool: "gcloud",
            file: "completion.zsh.inc",
            format: "bashcompinit",
          },
          declaredIn: "/pkg/completions.toml",
          dir: "/config",
        },
        {
          command: "ykman",
          source: {
            _tag: "Printed",
            run: ["ykman"],
            env: { _YKMAN_COMPLETE: "zsh_source" },
            format: "autoload",
          },
          declaredIn: "/pkg/completions.toml",
          dir: "/config",
        },
        {
          command: "fx",
          source: { _tag: "Printed", run: ["fx", "completion", "zsh"], format: "sourced" },
          declaredIn: "/pkg/completions.toml",
          dir: "/config",
        },
        {
          command: "tk",
          source: { _tag: "Binding", target: "_toolkit" },
          declaredIn: "/pkg/completions.toml",
          dir: "/config",
        },
      ]);
    }),
  );

  const invalidCases: readonly (readonly [string, string])[] = [
    ["an unsafe function name", `[bindings]\n"_foo;exit" = ["foo"]`],
    ["a file without a tool", `[commands.fd]\nfile = "_fd"`],
    ["both file and run", `[commands.fd]\ntool = "fd"\nfile = "_fd"\nrun = ["fd"]`],
    ["an empty run", `[commands.fd]\nrun = []`],
    ["a non-string env value", `[commands.fd]\nrun = ["fd"]\nenv = { A = 1 }`],
    ["a sourced flag without run", `[commands.fd]\nsourced = true`],
    [
      "a sourced flag on a shipped file",
      `[commands.fd]\ntool = "fd"\nfile = "_fd"\nsourced = true`,
    ],
    ["a non-boolean sourced flag", `[commands.fd]\nrun = ["fd"]\nsourced = "yes"`],
    ["a bashcompinit flag without file", `[commands.fd]\nbashcompinit = true`],
    [
      "a bashcompinit flag on a printed command",
      `[commands.fd]\nrun = ["fd"]\nbashcompinit = true`,
    ],
    [
      "a non-boolean bashcompinit flag",
      `[commands.fd]\ntool = "fd"\nfile = "_fd"\nbashcompinit = "yes"`,
    ],
    ["an unknown top-level key", `commandz = {}`],
    ["a command name with a slash", `[commands."a/b"]\nrun = ["x"]`],
    ["invalid TOML", `[commands`],
  ];

  test.each(invalidCases)(
    "rejects %s",
    // oxlint-disable-next-line typescript/promise-function-async -- bun:test awaits the Promise Effect.runPromise returns; Effect code avoids async/await.
    (_name, text) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const result = yield* Effect.result(parse("/pkg/completions.toml", text, "/pkg"));
          expect(Result.isFailure(result) && result.failure.message).toStartWith(
            "/pkg/completions.toml: ",
          );
        }).pipe(Effect.provide(Path.layer)),
      ),
  );
});

describe("discover and collect", () => {
  Testing.effect(
    "finds the config directory's file and each conf.d package's, then follows includes once",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* Testing.temporaryDirectory;
        const config = path.join(dir, "mise");
        const repo = path.join(dir, "repo");
        yield* Testing.writeFile(
          path.join(config, "completions.toml"),
          `include = ["../repo/completions.toml"]\n[commands.yazi]\nrun = ["yazi"]\n`,
        );
        yield* Testing.writeFile(
          path.join(repo, "completions.toml"),
          `include = ["packages/shell/completions.toml"]\n[commands.hk]\nrun = ["hk"]\n`,
        );
        yield* Testing.writeFile(
          path.join(repo, "packages/shell/completions.toml"),
          `[commands.gh]\nrun = ["gh"]\n`,
        );
        yield* Testing.writeFile(path.join(repo, "packages/xdg/mise.toml"), "");
        yield* fs.makeDirectory(path.join(config, "conf.d"));
        yield* fs.symlink(path.join(repo, "packages/shell"), path.join(config, "conf.d/shell"));
        yield* fs.symlink(path.join(repo, "packages/xdg"), path.join(config, "conf.d/xdg"));

        const roots = yield* discover(config);
        expect(roots).toEqual([
          { file: path.join(config, "completions.toml"), dir: config },
          { file: path.join(repo, "packages/shell/completions.toml"), dir: config },
        ]);
        const { entries, files } = yield* collect(roots);
        // A conf.d package resolves in the config directory, also when an
        // include reaches it first; any other include in its own directory.
        expect(entries.map((entry) => [entry.command, entry.dir])).toEqual([
          ["yazi", config],
          ["hk", repo],
          ["gh", config],
        ]);
        expect(files).toHaveLength(3);
      }),
  );

  Testing.effect("rejects a command declared twice", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const first = yield* Testing.writeFile(
        path.join(dir, "a.toml"),
        `include = ["b.toml"]\n[commands.gh]\nrun = ["gh"]\n`,
      );
      yield* Testing.writeFile(path.join(dir, "b.toml"), `[commands.gh]\nrun = ["gh"]\n`);
      const result = yield* Effect.result(collect([{ file: first, dir }]));
      expect(Result.isFailure(result) && result.failure.message).toBe(
        `gh is declared twice: in ${first} and ${path.join(dir, "b.toml")}`,
      );
    }),
  );

  Testing.effect(
    "fails when conf.d is not a directory instead of silently treating it as empty",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const dir = yield* Testing.temporaryDirectory;
        const config = path.join(dir, "mise");
        yield* Testing.writeFile(path.join(config, "conf.d"), "not a directory");
        const result = yield* Effect.result(discover(config));
        expect(Result.isFailure(result)).toBe(true);
      }),
  );
});
