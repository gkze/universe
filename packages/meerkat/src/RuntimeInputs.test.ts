import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path } from "effect";
import { bindingInputs, runtime, runtimeFiles, runtimeInputs, verifyV8 } from "#RuntimeInputs";
import { describe, expect, test } from "bun:test";
import { matchesV8, v8 } from "#V8";

// A fresh checkout omits the generated runtime and declarations. Keep the
// checked-in Rust and Swift boundaries and model only those generated inputs.
const fixture = Effect.gen(function* () {
  const root = yield* Testing.temporaryDirectory;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const checkout = path.resolve(import.meta.dir, "..");
  const paths = [...runtimeFiles, ...Object.keys(yield* bindingInputs(checkout))];
  for (const file of paths) {
    yield* fs.makeDirectory(path.dirname(`${root}/${file}`), { recursive: true });
    const original = `${checkout}/${file}`;
    const copy = `${root}/${file}`;
    if (file.endsWith("/effect.d.ts")) {
      yield* fs.writeFileString(copy, "// Generated from effect@fixture by test");
    } else if (file.endsWith("/effect.js")) {
      yield* fs.writeFileString(copy, "export const effect = 1;");
    } else if (file === "package.json") {
      yield* fs.writeFileString(copy, JSON.stringify({ dependencies: { effect: "fixture" } }));
    } else {
      yield* fs.copyFile(original, copy);
    }
  }
  const append = (file: string, data: string) =>
    fs.writeFileString(`${root}/${file}`, data, { flag: "a" });
  return { root, fs, append, source: yield* runtimeInputs(root) };
});

describe("Meerkat runtime inputs", () => {
  test("the prebuilt archive requires a single matching V8 lock record", () => {
    const record = { name: "v8", version: v8.version };
    expect(matchesV8({ package: [record] })).toBe(true);
    for (const rows of [[], [record, record], [{ ...record, version: "0.0.0" }]]) {
      expect(matchesV8({ package: rows })).toBe(false);
    }
    expect(matchesV8({})).toBe(false);
  });

  Testing.effect("refuses a mismatched Cargo lock and the wrong archive bytes", () =>
    Effect.gen(function* () {
      const { fs, root } = yield* fixture;
      const file = `${root}/Cargo.lock`;
      const lock = yield* fs.readFileString(file);
      yield* fs.writeFileString(file, lock.replace(v8.version, "0.0.0"));
      expect((yield* Effect.flip(runtimeInputs(root)))._tag).toBe("RuntimeInputError");
      expect((yield* Effect.flip(verifyV8(file)))._tag).toBe("RuntimeInputError");
    }),
  );

  Testing.effect(
    "runtime declaration and JavaScript changes stay separate from the Swift boundary",
    () =>
      Effect.gen(function* () {
        const { root, source, append } = yield* fixture;
        const paths = [
          "Sources/meerkat-rules/deno.d.ts",
          "Sources/meerkat-rules/effect.d.ts",
          `Sources/${runtime}/js/effect.js`,
        ];
        for (const file of paths) {
          yield* append(file, "\n// changed");
          const next = yield* runtimeInputs(root);
          expect(next.inputs[file]).not.toBe(source.inputs[file]);
          expect(next.bindings).toEqual(source.bindings);
        }
        const swift = Object.keys(source.bindings).find((file) => file.endsWith(".swift"));
        expect(swift).toBeDefined();
        const prior = yield* runtimeInputs(root);
        yield* append(swift ?? "", "\n// changed");
        const next = yield* runtimeInputs(root);
        expect(next.bindings).not.toEqual(prior.bindings);
        expect(next.inputs).toEqual(prior.inputs);
      }),
  );

  Testing.effect(
    "rejects mismatched declarations, missing generated code and conflicting UniFFI",
    () =>
      Effect.gen(function* () {
        const { fs, root, append } = yield* fixture;
        for (const file of ["deno", "effect"]) {
          const path = `${root}/Sources/meerkat-rules/${file}.d.ts`;
          const original = yield* fs.readFileString(path);
          yield* fs.writeFileString(path, "// incorrect version");
          expect((yield* Effect.flip(runtimeInputs(root)))._tag).toBe("RuntimeInputError");
          yield* fs.writeFileString(path, original);
        }
        yield* append("Cargo.lock", '\n[[package]]\nname = "uniffi_bindgen"\nversion = "9.9.9"\n');
        expect((yield* Effect.flip(runtimeInputs(root)))._tag).toBe("RuntimeInputError");
        yield* fs.remove(`${root}/Sources/${runtime}/js/effect.js`);
        expect((yield* Effect.flip(runtimeInputs(root)))._tag).toBe("PlatformError");
      }),
  );
});
