import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path } from "effect";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { expect } from "bun:test";

Testing.effect("Git selects only the matching forge profile and has no fallback", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* Testing.temporaryDirectory;
    const home = yield* fs.realPath(root);
    const config = yield* Testing.writeFile(
      path.join(home, "git/config"),
      yield* fs.readFileString(
        path.resolve(import.meta.dir, "../../../packages/git/files/git/config"),
      ),
    );
    yield* Testing.writeFile(
      path.join(home, "git/user"),
      '[includeIf "gitdir:~/forge/team/"]\npath = profile\n[includeIf "gitdir:~/forge/gone/"]\npath = missing\n',
    );
    yield* Testing.writeFile(
      path.join(home, "git/profile"),
      "[user]\nname = Fixture\n[commit]\ngpgSign = true\n",
    );
    for (const group of ["team", "team-extra", "gone", "other"]) {
      const cwd = path.join(home, "forge", group, "repo");
      yield* fs.makeDirectory(cwd, { recursive: true });
      const git = (...args: readonly string[]) =>
        Run.text(
          ChildProcess.make("git", args, {
            cwd,
            stdin: "ignore",
            extendEnv: true,
            env: {
              HOME: home,
              GIT_CONFIG_GLOBAL: config,
              GIT_CONFIG_NOSYSTEM: "1",
              GIT_CONFIG_COUNT: "0",
              GIT_DIR: path.join(cwd, ".git"),
              GIT_WORK_TREE: cwd,
              GIT_OBJECT_DIRECTORY: path.join(cwd, ".git/objects"),
              GIT_INDEX_FILE: path.join(cwd, ".git/index"),
            },
          }),
        );
      yield* git("init", "--quiet");
      const values = (yield* git("config", "--list", "--includes")).split("\n");
      expect(values).toContain("user.useconfigonly=true");
      expect(values.includes("user.name=Fixture")).toBe(group === "team");
      expect(values.includes("commit.gpgsign=true")).toBe(group === "team");
    }
  }),
);

Testing.effect("SSH resolves the managed defaults with only a synthetic agent include", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* Testing.temporaryDirectory;
    const source = yield* fs.readFileString(
      path.resolve(import.meta.dir, "../../../packages/ssh/files/ssh/config"),
    );
    const include = yield* Testing.writeFile(
      path.join(root, "user"),
      "Host sample.invalid\n  IdentityAgent /fixture/agent\nHost *\n",
    );
    const config = yield* Testing.writeFile(
      path.join(root, "config"),
      source.replace("Include config.d/*", `Include "${include}"`),
    );
    for (const host of ["sample.invalid", "github.com"]) {
      const settings = (yield* Run.text(
        ChildProcess.make("ssh", ["-G", "-F", config, host], {
          stdin: "ignore",
          extendEnv: true,
        }),
      )).split("\n");
      expect(settings).toContain("forwardagent no");
      expect(settings).toContain("forwardx11 no");
      expect(settings.includes("identityagent /fixture/agent")).toBe(host === "sample.invalid");
      if (host === "github.com") {
        expect(settings).toContain("user git");
      }
    }
  }),
);
