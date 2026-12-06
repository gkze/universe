import * as Testing from "@universe/effect-bun/Testing";
import { ConfigProvider, Effect, Fiber, FileSystem, Layer, Path, Result } from "effect";
import { Mise, configDir, inputsOf, xdg } from "#mise";
import { describe, expect } from "bun:test";
import { TestClock } from "effect/testing";

describe("inputsOf", () => {
  Testing.effect("lists conf.d, then each existing declaration and mise.lock", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const config = path.join(dir, "mise");
      const declared = yield* Testing.writeFile(path.join(config, "completions.toml"), "");
      yield* Testing.writeFile(path.join(config, "mise.lock"), "");
      yield* fs.makeDirectory(path.join(config, "conf.d"));
      const other = yield* Testing.writeFile(path.join(dir, "pkg/completions.toml"), "");
      expect(yield* inputsOf(config, [declared, other])).toEqual([
        path.join(config, "conf.d"),
        path.join(config, "mise.lock"),
        declared,
        other,
      ]);
    }),
  );
});

const withEnv = (env: Record<string, string>) =>
  ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));

describe("xdg and configDir", () => {
  Testing.effect("xdg prefers the explicit variable and falls back under HOME", () =>
    Effect.gen(function* () {
      const explicit = yield* xdg("XDG_CACHE_HOME", ".cache").pipe(
        Effect.provide(withEnv({ XDG_CACHE_HOME: "/custom/cache", HOME: "/Users/a" })),
      );
      const fallback = yield* xdg("XDG_CACHE_HOME", ".cache").pipe(
        Effect.provide(withEnv({ HOME: "/Users/a" })),
      );
      expect(explicit).toBe("/custom/cache");
      expect(fallback).toBe("/Users/a/.cache");
    }),
  );

  Testing.effect("configDir resolves MISE_CONFIG_DIR, then XDG_CONFIG_HOME/mise, then HOME", () =>
    Effect.gen(function* () {
      const direct = yield* configDir.pipe(
        Effect.provide(
          withEnv({ MISE_CONFIG_DIR: "/direct/mise", XDG_CONFIG_HOME: "/xdg", HOME: "/Users/a" }),
        ),
      );
      const fromXdg = yield* configDir.pipe(
        Effect.provide(withEnv({ XDG_CONFIG_HOME: "/xdg", HOME: "/Users/a" })),
      );
      const fromHome = yield* configDir.pipe(Effect.provide(withEnv({ HOME: "/Users/a" })));
      expect(direct).toBe("/direct/mise");
      expect(fromXdg).toBe("/xdg/mise");
      expect(fromHome).toBe("/Users/a/.config/mise");
    }),
  );
});

describe("Mise.layer", () => {
  Testing.effect("passes -C, cwd, and env for each domain operation", () =>
    Effect.gen(function* () {
      const spawner = yield* Testing.fakeSpawner(({ argv }) => {
        const subcommand = argv[3] ?? "";
        const outputs: Readonly<Record<string, string>> = {
          ls: '{"rg":[]}',
          "bin-paths": "/a/bin\n\n/b/bin\n",
          where: "  /install/fd  \n",
          which: "/bin/gh\n",
          exec: "printed output\n",
          usage: 'bin "mise"\n',
        };
        return { stdout: outputs[subcommand] ?? "" };
      });
      const layer = Mise.layer.pipe(Layer.provide(spawner.layer));

      const results = yield* Effect.gen(function* () {
        const mise = yield* Mise;
        return {
          list: yield* mise.list("/work"),
          binPaths: yield* mise.binPaths("/work"),
          where: yield* mise.where("/work", "fd"),
          which: yield* mise.which("/work", "gh"),
          exec: yield* mise.exec("/work", ["gh", "--version"], { NO_COLOR: "1" }),
          usage: yield* mise.usage("/work"),
        };
      }).pipe(Effect.provide(layer));

      expect(results).toEqual({
        list: '{"rg":[]}',
        binPaths: ["/a/bin", "/b/bin"],
        where: "/install/fd",
        which: "/bin/gh",
        exec: "printed output\n",
        usage: 'bin "mise"\n',
      });

      const calls = yield* spawner.calls;
      expect(
        calls.map(({ argv, options }) => ({ argv, cwd: options.cwd, env: options.env })),
      ).toEqual([
        {
          argv: ["mise", "-C", "/work", "ls", "--current", "--json"],
          cwd: "/work",
          env: undefined,
        },
        { argv: ["mise", "-C", "/work", "bin-paths"], cwd: "/work", env: undefined },
        { argv: ["mise", "-C", "/work", "where", "fd"], cwd: "/work", env: undefined },
        { argv: ["mise", "-C", "/work", "which", "gh"], cwd: "/work", env: undefined },
        {
          argv: ["mise", "-C", "/work", "exec", "--", "gh", "--version"],
          cwd: "/work",
          env: { NO_COLOR: "1" },
        },
        { argv: ["mise", "-C", "/work", "usage"], cwd: "/work", env: undefined },
      ]);
    }),
  );

  Testing.effect("maps non-zero exit to MiseError with reason Exit", () =>
    Effect.gen(function* () {
      const spawner = yield* Testing.fakeSpawner(() => ({
        exitCode: 2,
        stderr: "tool not installed\n",
      }));
      const layer = Mise.layer.pipe(Layer.provide(spawner.layer));

      const outcome = yield* Mise.use((mise) => mise.where("/work", "missing")).pipe(
        Effect.provide(layer),
        Effect.result,
      );

      expect(Result.isFailure(outcome)).toBe(true);
      if (Result.isFailure(outcome)) {
        expect(outcome.failure._tag).toBe("MiseError");
        expect(outcome.failure.reason).toBe("Exit");
        expect(outcome.failure.message).toContain("tool not installed");
      }
    }),
  );

  Testing.effect("maps timeout to MiseError with reason Timeout", () =>
    Effect.gen(function* () {
      const spawner = yield* Testing.fakeSpawner(() => Effect.never);
      const layer = Mise.layer.pipe(Layer.provide(spawner.layer));

      const fiber = yield* Mise.use((mise) => mise.exec("/work", ["slow"])).pipe(
        Effect.provide(layer),
        Effect.result,
        Effect.forkChild,
      );
      yield* TestClock.adjust("31 seconds");
      const outcome = yield* Fiber.join(fiber);

      expect(Result.isFailure(outcome)).toBe(true);
      if (Result.isFailure(outcome)) {
        expect(outcome.failure._tag).toBe("MiseError");
        expect(outcome.failure.reason).toBe("Timeout");
      }
    }).pipe(Effect.provide(TestClock.layer())),
  );
});
