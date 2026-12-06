import * as Testing from "@universe/effect-bun/Testing";
import { Effect, FileSystem, Path } from "effect";
import { describe, expect } from "bun:test";
import { inputsOf } from "#mise";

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
