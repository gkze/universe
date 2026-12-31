/**
 * Mutations use the real recipe and filesystem. Replace only
 * compiler processes so the fast suite never launches a release build.
 */
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem } from "effect";
import { describe, expect } from "bun:test";
import { generated, project, wrappers } from "#Inputs";
import type { Host } from "#Host";
import type { Mode } from "#Build";
import { digest } from "#NativeBuild";
import { recipe } from "#Build";
import { resolve } from "#Pins";

const revision = "b".repeat(40);
const git = "https://example.invalid/oxc";
const crate = `[package]
name = "test"
version = "1.0.0"
[dependencies]
oxc_linter = { version = "=1.0.0", git = "${git}", rev = "${revision}" }
`;
const lock = `[[package]]
name = "oxc_linter"
version = "1.0.0"
source = "git+${git}?rev=${revision}#${revision}"
`;
const binary = "example.darwin-arm64.node";
const manifest = {
  name: "example",
  type: "module",
  imports: { "#native": "./src/native.js" },
  exports: { ".": "./src/index.ts" },
  dependencies: { effect: "1.0.0" },
  devDependencies: { oxlint: "1.0.0" },
  napi: { binaryName: "example", targets: ["aarch64-apple-darwin"] },
};
const packageJson = JSON.stringify(manifest);
const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* Testing.temporaryDirectory;
  const cwd = `${root}/${project}`;
  const cache = `${cwd}/.build/oxlint`;
  yield* fs.makeDirectory(cache, { recursive: true });
  yield* fs.makeDirectory(`${cwd}/src`);
  yield* fs.writeFileString(`${root}/Cargo.toml`, "[workspace]");
  yield* fs.writeFileString(`${root}/Cargo.lock`, lock);
  yield* fs.writeFileString(`${cwd}/Cargo.toml`, crate);
  yield* fs.writeFileString(`${cwd}/package.json`, packageJson);
  const write = (file: string, value: string) => fs.writeFileString(`${cwd}/${file}`, value);
  yield* Effect.forEach(
    ["build.rs", "src/native.rs", ...wrappers.map((name) => `src/${name}`)],
    (file) => write(file, "original"),
  );
  const calls: string[] = [];
  const options = {
    stale: false,
    reused: false,
    binaryDrift: false,
    bundleDrift: false,
    diagnostics: "ok",
    installed: "ok",
  };
  const tools: Host = {
    bundle: (directory) =>
      fs
        .writeFileString(
          `${directory}/src/${options.bundleDrift ? "index.ts" : "chunk.js"}`,
          "bundle",
        )
        .pipe(Effect.as(directory)),
    probe: () => Effect.succeed(digest(options.installed)),
    compile: (out, target) =>
      Effect.gen(function* () {
        const clean = target !== undefined;
        calls.push(clean ? "clean" : "build");
        for (const name of generated) {
          yield* fs.writeFileString(`${out}/${name}`, clean && options.stale ? "stale" : name);
        }
        yield* fs.writeFileString(
          `${out}/${binary}`,
          clean && options.binaryDrift
            ? "different bytes"
            : yield* fs.readFileString(`${cwd}/src/native.rs`),
        );
        return { addonFresh: options.reused, rebuilt: options.reused ? 0 : 1 };
      }).pipe(Effect.orDie),
    test: (path) =>
      Effect.gen(function* () {
        calls.push("test");
        expect(path).not.toBe(cwd);
        if (!options.binaryDrift) {
          expect(yield* fs.readFileString(`${path}/src/${binary}`)).toBe(
            yield* fs.readFileString(`${cwd}/src/native.rs`),
          );
        }
        expect(yield* fs.readFileString(`${path}/src/index.ts`)).toBe(
          yield* fs.readFileString(`${cwd}/src/index.ts`),
        );
        return digest(options.diagnostics);
      }).pipe(Effect.orDie),
  };
  const run = (mode: Mode) => recipe(root, { mode }, tools).pipe(Effect.scoped);
  yield* run("build");
  expect(calls.splice(0)).toEqual(["build", "test"]);
  return { fs, cwd, cache, root, calls, run, write, options };
});

describe("Oxlint Effect recipe", () => {
  Testing.effect("each invocation builds and probes current sources", () =>
    Effect.gen(function* () {
      const { calls, run, write } = yield* fixture;
      for (const file of ["src/index.ts", "src/native.rs", "build.rs"]) {
        yield* write(file, "changed");
        yield* run("verify");
        expect(calls.splice(0)).toEqual(["build", "test"]);
      }
    }),
  );
  Testing.effect("compares tracked bindings and refuses to install before a match", () =>
    Effect.gen(function* () {
      const { fs, calls, cwd, run, write } = yield* fixture;
      for (const name of generated) {
        yield* write(`src/${name}`, "edited");
        yield* fs.remove(`${cwd}/src/${binary}`);
        expect((yield* Effect.flip(run("verify")))._tag).toBe("OxlintBuildError");
        expect(yield* fs.exists(`${cwd}/src/${binary}`)).toBe(false);
        yield* run("build");
        expect(yield* fs.readFileString(`${cwd}/src/${name}`)).toBe(name);
      }
      expect(calls).toContain("test");
    }),
  );
  Testing.effect("the loader package name and additional napi options affect code generation", () =>
    Effect.gen(function* () {
      const { calls, run, write } = yield* fixture;
      const renamed = packageJson.replace('"example"', '"renamed"');
      yield* write("package.json", renamed);
      yield* run("verify");
      expect(calls.splice(0)).toEqual(["build", "test"]);
      yield* write("package.json", renamed.replace('"napi":{', '"napi":{"packageName":"changed",'));
      yield* run("verify");
      expect(calls).toEqual(["build", "test"]);
    }),
  );
  Testing.effect("a consumer can test its installation without replacing the workspace addon", () =>
    Effect.gen(function* () {
      const { fs, cwd, calls, run, write } = yield* fixture;
      yield* write("src/native.rs", "candidate");
      const result = yield* run({ materialize: (directory) => Effect.succeed(directory) });
      expect(result.installedDiagnostics).toBe(result.comparison?.diagnostics);
      expect(calls.splice(0)).toEqual(["build", "test", "clean", "test"]);
      const failure = yield* Effect.flip(run({ materialize: () => Effect.fail("unavailable") }));
      expect(failure.message).toContain("unavailable");
      expect(yield* fs.readFileString(`${cwd}/src/${binary}`)).toBe("original");
    }),
  );
  Testing.effect("compares fresh generated interfaces and repeats both diagnostic probes", () =>
    Effect.gen(function* () {
      const { calls, run, options } = yield* fixture;
      const clean = yield* run("qualify");
      expect(clean.comparison?.interfaces).toBe(clean.interfaces);
      expect(calls.splice(0)).toEqual(["build", "test", "clean", "test"]);
      options.stale = true;
      expect((yield* Effect.flip(run("qualify")))._tag).toBe("OxlintBuildError");
    }),
  );
  Testing.effect("a clean comparison must have compiled the addon", () =>
    Effect.gen(function* () {
      const { run, options } = yield* fixture;
      options.reused = true;
      expect((yield* Effect.flip(run("qualify"))).message).toContain("reused the addon");
    }),
  );
  Testing.effect("identical interfaces and diagnostics cannot excuse different addon bytes", () =>
    Effect.gen(function* () {
      const { run, options } = yield* fixture;
      options.binaryDrift = true;
      expect((yield* Effect.flip(run("qualify"))).message).toContain("Native addon differs");
    }),
  );
  Testing.effect("Oxc version and Git revisions must match the resolved lock", () =>
    Effect.gen(function* () {
      expect((yield* resolve(packageJson, crate, lock)).revision).toBe(revision);
      for (const wrong of [
        lock.replaceAll(revision, "a".repeat(40)),
        lock.replace("1.0.0", "1.0.1"),
      ]) {
        yield* Effect.flip(resolve(packageJson, crate, wrong));
      }
      yield* Effect.flip(resolve(packageJson, crate.replace(revision, "main"), lock));
    }),
  );
  Testing.effect("reject a wrapper changed during bundling", () =>
    Effect.gen(function* () {
      const { run, options } = yield* fixture;
      options.bundleDrift = true;
      expect((yield* Effect.flip(run("qualify"))).message).toContain("Bundled addon");
    }),
  );
  Testing.effect("equal probes cannot hide changes to the installed package", () =>
    Effect.gen(function* () {
      const { run, fs, cwd } = yield* fixture;
      const broken = JSON.stringify({ ...manifest, exports: { ".": "./missing.js" } });
      const changes = [
        (root: string) => fs.writeFileString(`${root}/package.json`, broken),
        (root: string) => fs.remove(`${root}/src/native.d.ts`),
        ...[binary, ...generated, "index.ts", "chunk.js", "extra.js"].map(
          (name) => (root: string) => fs.writeFileString(`${root}/src/${name}`, "tampered"),
        ),
      ];
      for (const change of changes) {
        const materialize = (root: string) => change(root).pipe(Effect.as(root));
        const failure = yield* Effect.flip(run({ materialize }));
        expect(failure.message).toContain("Installed package differs");
      }
      expect(yield* fs.readFileString(`${cwd}/src/${binary}`)).toBe("original");
    }),
  );
  Testing.effect("a link to identical bytes cannot replace an installed file", () =>
    Effect.gen(function* () {
      const { run, fs } = yield* fixture;
      const materialize = Effect.fn(function* (root: string) {
        const file = `${root}/src/Probe.ts`;
        yield* fs.remove(file);
        yield* fs.symlink("index.ts", file);
        return root;
      });
      expect((yield* Effect.flip(run({ materialize }))).message).toContain("regular package file");
    }),
  );
  Testing.effect("a failed installed probe prevents installation", () =>
    Effect.gen(function* () {
      const { calls, run, options, write, fs, cwd } = yield* fixture;
      yield* write("src/native.rs", "edited");
      options.installed = "different observations";
      expect((yield* Effect.flip(run("qualify")))._tag).toBe("OxlintBuildError");
      expect(calls.splice(0)).toEqual(["build", "test", "clean", "test"]);
      expect(yield* fs.readFileString(`${cwd}/src/${binary}`)).toBe("original");
      yield* run("verify");
      expect(calls).toEqual(["build", "test"]);
    }),
  );
});
