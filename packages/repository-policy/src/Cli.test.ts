import * as Testing from "effected/bun/testing";
import { Effect, Path } from "effect";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { expect } from "bun:test";

Testing.effect(
  "check scans option-like paths against all addresses and diagnose ignores profiles",
  () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const root = yield* Testing.temporaryDirectory;
      const options = { cwd: root, env: { XDG_CONFIG_HOME: root } };
      const bin = path.join(import.meta.dir, "Bin.ts");
      const run = (command: string) =>
        Run.text(
          ChildProcess.make("bun", ["--no-install", bin, command, "--", "--help"], {
            extendEnv: true,
            stdin: "ignore",
            ...options,
          }),
          { trim: false },
        );
      yield* Testing.writeFile(path.join(root, "apps/user-sample/README.md"), "");
      yield* Testing.writeFile(
        path.join(root, "git/profiles/test.local"),
        "[user]\nemail = private@example.invalid\nemail = extra@example.invalid\n",
      );
      yield* Testing.writeFile(path.join(root, "--help"), "PRIVATE@example.invalid");
      const failure = yield* run("check").pipe(Effect.flip);
      expect(failure.stderr).toContain("--help:1:1: error: [private-email]");
      expect(failure.stderr).not.toContain("example.invalid");
      expect(yield* run("diagnose")).toBe("");
      yield* Testing.writeFile(path.join(root, "--help"), "public");
      expect(yield* run("check")).toBe("");
    }),
);

Testing.effect("requires a regular README for apps and packages", () =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const root = yield* Testing.temporaryDirectory;
    const bin = path.join(import.meta.dir, "Bin.ts");
    const files = ["apps/cli-demo/src/main.ts", "packages/demo/src/Example.ts"];
    yield* Effect.forEach(files, (file) => Testing.writeFile(path.join(root, file), ""));
    const run = Run.text(
      ChildProcess.make("bun", ["--no-install", bin, "diagnose", "--", ...files], {
        extendEnv: true,
        stdin: "ignore",
        cwd: root,
      }),
      { trim: false },
    );
    const failure = yield* run.pipe(Effect.flip);
    const guides = ["apps/cli-demo/README.md", "packages/demo/README.md"];
    yield* Effect.forEach(guides, (file) => {
      expect(failure.stderr).toContain(`${file}:1:1: error: [layout] Missing required file`);
      return Testing.writeFile(path.join(root, file), "# Demo\n");
    });
    expect(yield* run).toBe("");
  }),
);
