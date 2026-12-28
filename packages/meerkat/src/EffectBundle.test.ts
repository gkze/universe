import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Option } from "effect";
import { embedded } from "#EffectBundle";
import { expect } from "bun:test";

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* Testing.temporaryDirectory;
  const installed = `${root}/node_modules/effect`;
  const js = `${root}/Sources/meerkat-runtime/js`;
  const types = `${root}/Sources/meerkat-rules`;
  const version = "0.0.1";
  yield* Effect.forEach([`${installed}/dist`, js, types], (dir) =>
    fs.makeDirectory(dir, { recursive: true }),
  );
  const files = {
    [`${root}/package.json`]: JSON.stringify({ dependencies: { effect: version } }),
    [`${installed}/package.json`]: JSON.stringify({ name: "effect", version }),
    [`${installed}/dist/index.js`]: "export const value = 'runtime fixture';",
    [`${installed}/dist/index.d.ts`]: "export declare const value: string;",
  };
  yield* Effect.forEach(Object.entries(files), ([path, text]) => fs.writeFileString(path, text));
  return { root, fs, js: `${js}/effect.js`, types: `${types}/effect.d.ts`, version };
});

Testing.effect("the bundler resolves its own Effect installation and preserves fresh outputs", () =>
  Effect.gen(function* () {
    const { fs, root, js, types, version } = yield* fixture;
    yield* embedded(root, false);
    expect(yield* fs.readFileString(js)).toContain("runtime fixture");
    expect(yield* fs.readFileString(types)).toContain(`effect@${version} `);
    const stamp = new Date("2000-01-01T00:00:00Z");
    yield* Effect.forEach([js, types], (output) => fs.utimes(output, stamp, stamp));
    yield* embedded(root, false);
    for (const output of [js, types]) {
      expect((yield* fs.stat(output)).mtime).toEqual(Option.some(stamp));
    }
    yield* fs.writeFileString(types, "stale");
    expect((yield* Effect.flip(embedded(root, true)))._tag).toBe("EffectBundleError");
    expect(yield* fs.readFileString(types)).toBe("stale");
  }),
);

Testing.effect("an incompatible Effect installation cannot overwrite either generated output", () =>
  Effect.gen(function* () {
    const { fs, root, js, types } = yield* fixture;
    const changed = JSON.stringify({ dependencies: { effect: "0.0.2" } });
    yield* fs.writeFileString(`${root}/package.json`, changed);
    const error = yield* Effect.flip(embedded(root, false));
    expect(error).toMatchObject({
      _tag: "EffectBundleError",
      message: "Expected effect@0.0.2, resolved effect@0.0.1",
    });
    expect(yield* fs.exists(js)).toBe(false);
    expect(yield* fs.exists(types)).toBe(false);
  }),
);
