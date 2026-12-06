import * as Testing from "@universe/effect-bun/Testing";
import { Effect, FileSystem, Layer, Path, Result } from "effect";
import { Mise, MiseError } from "#mise";
import { describe, expect } from "bun:test";
import { generate, stampsFile } from "#zsh-completions";

const unimplemented = (method: string) =>
  Effect.fail(new MiseError({ message: `unexpected ${method}`, reason: "Exit" }));

const fakeMise = (binPath: string) =>
  Layer.succeed(
    Mise,
    Mise.of({
      list: () => unimplemented("list"),
      binPaths: () => unimplemented("binPaths"),
      where: () => unimplemented("where"),
      usage: () => unimplemented("usage"),
      which: () => Effect.succeed(binPath),
      exec: () => Effect.succeed("#compdef gh\n"),
    }),
  );

describe("generate stamp recovery", () => {
  Testing.effect("rebuilds completions when .stamps.json is malformed", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const out = path.join(dir, "out");
      const bin = yield* Testing.writeFile(path.join(dir, "bin/gh"), "");
      yield* Testing.writeFile(path.join(out, stampsFile), "{not valid json");

      const failures = yield* generate({
        entries: [
          {
            command: "gh",
            source: { _tag: "Printed", run: ["gh", "completion", "zsh"], format: "autoload" },
            declaredIn: path.join(dir, "completions.toml"),
          },
        ],
        inputs: ["/some/mise.lock"],
        outDir: out,
      }).pipe(Effect.provide(fakeMise(bin)));

      expect(failures).toEqual([]);
      expect(yield* fs.readFileString(path.join(out, "_gh"))).toBe("#compdef gh\n");
    }),
  );

  Testing.effect("fails when .stamps.json cannot be read as a file", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const out = path.join(dir, "out");
      yield* fs.makeDirectory(path.join(out, stampsFile), { recursive: true });

      const mise = fakeMise(path.join(dir, "bin/gh"));
      const outcome = yield* generate({
        entries: [
          {
            command: "gh",
            source: { _tag: "Printed", run: ["gh", "completion", "zsh"], format: "autoload" },
            declaredIn: path.join(dir, "completions.toml"),
          },
        ],
        inputs: ["/some/mise.lock"],
        outDir: out,
      }).pipe(Effect.provide(mise), Effect.result);

      expect(Result.isFailure(outcome)).toBe(true);
    }),
  );
});
