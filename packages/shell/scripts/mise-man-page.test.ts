import * as Testing from "@universe/effect-bun/Testing";
import { ConfigProvider, Effect, FileSystem, Layer, Option, Path, Ref, Result } from "effect";
import { Mise, MiseError } from "#mise";
import { describe, expect, test } from "bun:test";
import { pageBeside, writeMisePage } from "#mise-man-page";

const unimplemented = (method: string) =>
  Effect.fail(new MiseError({ message: `unexpected ${method}`, reason: "Exit" }));

const withPath = (value: string) =>
  ConfigProvider.layer(ConfigProvider.fromEnvRecord({ PATH: value }));

describe("pageBeside", () => {
  test.each([
    ["/Users/a/.local/bin/mise", "/Users/a/.local/share/man/man1/mise.1"],
    ["/opt/homebrew/bin/mise", "/opt/homebrew/share/man/man1/mise.1"],
  ])("puts %s's page under share/man beside its bin directory", (program, page) => {
    expect(pageBeside(program)).toEqual(Option.some(page));
  });

  test.each([["/Users/a/.local/mise"], ["/usr/sbin/mise"], ["mise"]])(
    "finds no page for %s, which isn't in a bin directory",
    (program) => {
      expect(pageBeside(program)).toEqual(Option.none());
    },
  );
});

describe("writeMisePage", () => {
  Testing.effect("renders mise's usage spec into share/man/man1/mise.1 beside bin/mise", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* Testing.temporaryDirectory;
      const binDir = path.join(root, "local/bin");
      const binary = yield* Testing.writeFile(path.join(binDir, "mise"), "#!/bin/sh\n");
      yield* fs.chmod(binary, 0o755);

      const seen = yield* Ref.make<readonly { readonly spec: string; readonly env: unknown }[]>([]);
      const mise = Layer.succeed(
        Mise,
        Mise.of({
          list: () => unimplemented("list"),
          binPaths: () => unimplemented("binPaths"),
          where: () => unimplemented("where"),
          which: () => unimplemented("which"),
          usage: () => Effect.succeed('bin "mise"\n'),
          exec: (_dir, argv, env) =>
            Effect.gen(function* () {
              const specFile = argv[4] ?? "";
              const outFile = argv[6] ?? "";
              const spec = yield* fs.readFileString(specFile);
              yield* Ref.update(seen, (prev) => [...prev, { spec, env }]);
              yield* fs.writeFileString(outFile, `.TH MISE 1\n${spec}`);
              return "";
            }).pipe(
              Effect.provideService(FileSystem.FileSystem, fs),
              Effect.mapError((error) => new MiseError({ message: error.message, reason: "Exit" })),
            ),
        }),
      );

      const emptyDir = path.join(root, "empty");
      const env = Layer.merge(mise, withPath(`${emptyDir}:${binDir}`));
      const result = yield* writeMisePage("/home").pipe(Effect.provide(env));

      const expectedPage = path.join(root, "local/share/man/man1/mise.1");
      expect(result).toEqual({ page: expectedPage, inputs: [binary] });
      expect(yield* fs.readFileString(expectedPage)).toBe('.TH MISE 1\nbin "mise"\n');
      expect(yield* Ref.get(seen)).toEqual([{ spec: 'bin "mise"\n', env: { NO_COLOR: "1" } }]);
    }),
  );

  Testing.effect("fails when mise is not on PATH", () =>
    Effect.gen(function* () {
      const root = yield* Testing.temporaryDirectory;
      const mise = Layer.succeed(
        Mise,
        Mise.of({
          list: () => unimplemented("list"),
          binPaths: () => unimplemented("binPaths"),
          where: () => unimplemented("where"),
          which: () => unimplemented("which"),
          exec: () => unimplemented("exec"),
          usage: () => unimplemented("usage"),
        }),
      );

      const env = Layer.merge(mise, withPath(root));
      const outcome = yield* writeMisePage("/home").pipe(Effect.provide(env), Effect.result);

      expect(Result.isFailure(outcome) && outcome.failure.message).toBe("mise isn't on PATH");
    }),
  );

  Testing.effect("fails when mise on PATH is not in a bin directory", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* Testing.temporaryDirectory;
      const customDir = path.join(root, "tools");
      const binary = yield* Testing.writeFile(path.join(customDir, "mise"), "#!/bin/sh\n");
      yield* fs.chmod(binary, 0o755);

      const mise = Layer.succeed(
        Mise,
        Mise.of({
          list: () => unimplemented("list"),
          binPaths: () => unimplemented("binPaths"),
          where: () => unimplemented("where"),
          which: () => unimplemented("which"),
          exec: () => unimplemented("exec"),
          usage: () => unimplemented("usage"),
        }),
      );

      const env = Layer.merge(mise, withPath(customDir));
      const outcome = yield* writeMisePage("/home").pipe(Effect.provide(env), Effect.result);

      expect(Result.isFailure(outcome) && outcome.failure.message).toBe(
        `${binary} isn't in a bin directory man searches`,
      );
    }),
  );
});
