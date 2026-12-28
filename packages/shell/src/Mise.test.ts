import * as Testing from "effected/bun/testing";
import { ConfigProvider, Effect, Fiber, FileSystem, Layer, Path, Result } from "effect";
import { Mise, cacheFiles, configDir, inputsOf, xdg } from "#Mise";
import { describe, expect } from "bun:test";
import { ScriptedSpawner } from "effected/commands/ScriptedSpawner";
import { StagedFile } from "effected/files/StagedFile";
import { TestClock } from "effect/testing";
import { nodeProcessLiveness } from "effected/commands/node-sync";

describe("cacheFiles", () => {
  Testing.effect("sweeps during a live write without disturbing publication", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const file = path.join(dir, "_gh");
      yield* StagedFile.cache(file, "pending", nodeProcessLiveness).pipe(
        Effect.provideService(FileSystem.FileSystem, {
          ...fs,
          rename: (temporary, target) =>
            Effect.gen(function* () {
              expect(yield* cacheFiles(dir)).toEqual([]);
              expect(yield* fs.readFileString(temporary)).toBe("pending");
              yield* fs.rename(temporary, target);
            }).pipe(
              Effect.provideService(FileSystem.FileSystem, fs),
              Effect.provideService(Path.Path, path),
            ),
        }),
      );
      expect(yield* fs.readFileString(file)).toBe("pending");
      expect(yield* fs.readDirectory(dir)).toEqual(["_gh"]);
    }),
  );

  Testing.effect("preserves a directory substituted after validating the ownership link", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const seed = yield* Testing.writeFile(
        path.join(dir, ".effected-stage.2147483647.ab"),
        "partial",
      );
      const entry = yield* fs.lstat(seed);
      const ino = yield* Effect.fromOption(entry.ino);
      const owned = `${seed}.owned.${entry.dev}.${ino}`;
      yield* fs.link(seed, owned);
      const keep = path.join(owned, "keep");
      yield* cacheFiles(dir).pipe(
        Effect.provideService(FileSystem.FileSystem, {
          ...fs,
          remove: (file, options) =>
            Effect.gen(function* () {
              yield* fs.remove(file, options);
              if (file === seed) {
                yield* fs.remove(owned);
                yield* fs.makeDirectory(owned);
                yield* fs.writeFileString(keep, "unrelated");
              }
            }),
        }),
      );
      expect(yield* fs.readFileString(keep)).toBe("unrelated");
    }),
  );

  Testing.effect("preserves old staging lookalikes, including empty private directories", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const unexpected = path.join(dir, ".universe-atomic.2147483647.1.2");
      yield* fs.makeDirectory(unexpected, { mode: 0o700 });
      const keep = yield* Testing.writeFile(path.join(unexpected, "replacement"), "unrelated");
      const empty = path.join(dir, ".universe-atomic.2147483647.1.3");
      yield* fs.makeDirectory(empty, { mode: 0o700 });
      const other = path.join(dir, "_gh.1.1");
      yield* fs.makeDirectory(other, { mode: 0o700 });
      const legacy = yield* Testing.writeFile(path.join(dir, ".universe-atomic.1.1.1"), "pending");
      expect(yield* cacheFiles(dir)).toEqual([]);
      expect(yield* fs.readFileString(legacy)).toBe("pending");
      expect(yield* fs.readFileString(keep)).toBe("unrelated");
      expect(yield* fs.exists(empty)).toBe(true);
      expect(yield* fs.exists(other)).toBe(true);
    }),
  );

  Testing.effect("defers collection on PID reuse and skips links to unrelated data", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const reused = path.join(dir, `.effected-stage.${process.pid}.ab`);
      yield* fs.writeFileString(reused, "previous process");
      const entry = yield* fs.lstat(reused);
      const ino = yield* Effect.fromOption(entry.ino);
      const owned = `${reused}.owned.${entry.dev}.${ino}`;
      yield* fs.link(reused, owned);
      const link = path.join(dir, ".effected-stage.2147483647.ab");
      yield* fs.symlink(reused, link);
      expect(yield* cacheFiles(dir)).toEqual([]);
      expect(yield* fs.readFileString(link)).toBe("previous process");
      expect(yield* fs.exists(owned)).toBe(true);
    }),
  );

  Testing.effect("leaves unverified files and substituted entries alone during recovery", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const seed = path.join(dir, ".effected-stage.2147483647.ab");
      yield* fs.writeFileString(seed, "partial");
      const entry = yield* fs.lstat(seed);
      const ino = yield* Effect.fromOption(entry.ino);
      const owned = `${seed}.owned.${entry.dev}.${ino}`;
      yield* fs.link(seed, owned);
      yield* fs.remove(seed);
      yield* fs.writeFileString(seed, "unrelated");
      const fake = `${seed}.owned.0.0`;
      yield* fs.writeFileString(fake, "lookalike");
      yield* cacheFiles(dir);
      expect(yield* fs.exists(owned)).toBe(false);
      expect(yield* fs.readFileString(seed)).toBe("unrelated");
      expect(yield* fs.readFileString(fake)).toBe("lookalike");
    }),
  );
});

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
      const spawner = ScriptedSpawner.make((_command, args) => {
        const subcommand = args[2] ?? "";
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

      const calls = spawner.spawns;
      expect(
        calls.map(({ command, args, options }) => ({
          argv: [command, ...args],
          cwd: options.cwd,
          env: options.env,
        })),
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
          argv: ["mise", "-C", "/work", "exec", "--no-deps", "--", "gh", "--version"],
          cwd: "/work",
          env: { NO_COLOR: "1" },
        },
        { argv: ["mise", "-C", "/work", "usage"], cwd: "/work", env: undefined },
      ]);
    }),
  );

  Testing.effect("maps non-zero exit to MiseError with reason Exit", () =>
    Effect.gen(function* () {
      const spawner = ScriptedSpawner.make(() => ({
        exit: 2,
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
      const spawner = ScriptedSpawner.make(() => Effect.never);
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
