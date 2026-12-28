import * as Testing from "effected/bun/testing";
import { ConfigProvider, Effect, FileSystem, Option, Result } from "effect";
import { appVersion, bundleOptions, packageRoot, planRelease, runBundler, testSuite } from "#Build";
import { cargoBuild, runtimeLibrary as request } from "#Cargo";
import { describe, expect, test } from "bun:test";
import { linkedRuntime, swiftRuntime } from "#RuntimeBuild";
import { ScriptedSpawner } from "effected/commands/ScriptedSpawner";
import { buildMeerkat } from "#Native";

describe("Build helpers", () => {
  Testing.effect("plans the declared version using the package checkout", () =>
    Effect.gen(function* () {
      const spawner = ScriptedSpawner.make(() => ({ stdout: "publish=false" }));
      yield* planRelease().pipe(Effect.provide(spawner.layer));
      const [call] = spawner.spawns;
      expect(call?.command).toBe("swift");
      expect(call?.args).toEqual([
        "run",
        "--force-resolved-versions",
        "release",
        "plan",
        "--version",
        appVersion,
      ]);
      expect(call?.options.cwd).toBe(yield* packageRoot());
    }),
  );

  test("appVersion is a non-empty semver string", () => {
    expect(appVersion).toMatch(/^\d+\.\d+\.\d+/u);
  });
});

Testing.effect("SwiftPM supplies both the deployment target and the runtime search path", () =>
  Effect.gen(function* () {
    const root = yield* Testing.temporaryDirectory;
    const flags = ["-L", root, "-lmeerkat_runtime"];
    const probe = (linker: readonly string[], version?: string) => {
      const model = {
        platforms: version === undefined ? [] : [{ platformName: "macos", version }],
        targets: [
          {
            name: "CMeerkatRuntime",
            settings: [{ tool: "linker", kind: { unsafeFlags: { _0: linker } } }],
          },
        ],
      };
      const spawner = ScriptedSpawner.make(() => ({ stdout: JSON.stringify(model) }));
      return swiftRuntime(root).pipe(Effect.provide(spawner.layer));
    };
    expect(yield* probe(flags, "26.1")).toEqual({
      platform: { MACOSX_DEPLOYMENT_TARGET: "26.1" },
      directory: root,
      library: request.name,
    });
    expect(yield* Effect.isFailure(probe(flags))).toBe(true);
    expect(yield* Effect.isFailure(probe([...flags, "-L", "/other"], "26.1"))).toBe(true);
    expect(yield* Effect.isFailure(probe(["-L", root, "-lother"], "26.1"))).toBe(true);
  }),
);

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.realPath(yield* Testing.temporaryDirectory);
  const bin = `${root}/products`;
  yield* fs.makeDirectory(bin);
  const file = `${bin}/lib${request.name}.a`;
  yield* fs.writeFileString(file, "static archive");
  const target = {
    name: request.name,
    src_path: `${root}/lib.rs`,
    kind: [request.kind],
    crate_types: [request.kind],
  };
  const owner = {
    id: "runtime",
    name: request.package,
    manifest_path: `${root}/Cargo.toml`,
    targets: [target],
    dependencies: [],
  };
  const report = {
    workspace_root: root,
    target_directory: bin,
    build_directory: bin,
    packages: [owner],
  };
  const artifact = {
    reason: "compiler-artifact",
    package_id: owner.id,
    manifest_path: owner.manifest_path,
    target,
    filenames: [file],
    // oxlint-disable-next-line unicorn/no-null -- Cargo static libraries have no executable field value.
    executable: null,
  };
  const done = { reason: "build-finished", success: true };
  const records = [artifact, done].map((row) => JSON.stringify(row)).join("\n");
  return { root, bin, records, report, fs };
});

Testing.effect("stale, foreign or ambiguous Cargo artifacts cannot satisfy a build", () =>
  Effect.gen(function* () {
    const { root, bin, records, report, fs } = yield* fixture;
    const [artifact = "", finished = ""] = records.split("\n");
    const outside = `${root}/foreign.a`;
    yield* fs.writeFileString(outside, "old library");
    for (const stdout of [
      artifact,
      finished,
      [artifact, artifact, finished].join("\n"),
      records.replace('"package_id":"runtime"', '"package_id":"foreign"'),
      records.replace(`${bin}/lib${request.name}.a`, outside),
    ]) {
      const spawner = ScriptedSpawner.make(() => ({ stdout }));
      const build = cargoBuild(root, request, { report, env: {} }).pipe(
        Effect.provide(spawner.layer),
      );
      expect(yield* Effect.isFailure(build)).toBe(true);
    }
  }),
);

describe("Swift test prerequisites", () => {
  for (const exitCode of [0, 1]) {
    Testing.effect(
      `gates Swift tests on the release runtime build (exit ${String(exitCode)})`,
      () =>
        Effect.gen(function* () {
          const { root, bin, records, report } = yield* fixture;
          const spawner = ScriptedSpawner.make((command, args) => {
            if (command === "cargo") {
              return { exit: exitCode, stdout: records };
            }
            return args.includes("--show-bin-path") ? { stdout: bin } : {};
          });
          const prerequisite = cargoBuild(root, request, { report, env: {} }).pipe(
            Effect.as({ lint: root, tsrs: bin }),
          );
          const result = yield* testSuite(root, prerequisite).pipe(
            Effect.provide(spawner.layer),
            Effect.result,
          );
          const calls = spawner.spawns;
          const build = calls.findIndex(
            ({ command, args }) => command === "cargo" && args[0] === "build",
          );
          const suite = calls.findIndex(
            ({ command, args }) => command === "swift" && args[0] === "test",
          );
          expect(calls[build]?.args).toContain("--locked");
          expect(calls[build]?.args).toContain("--release");
          expect(calls[build]?.args).toContain("meerkat-runtime");
          expect(calls[build]?.options.cwd).toBe(root);
          expect(calls[build]?.options.extendEnv).toBe(false);
          expect(Result.isSuccess(result)).toBe(exitCode === 0);
          if (exitCode === 0) {
            expect(suite).toBeGreaterThan(build);
            expect(calls[suite]?.options.env?.["MEERKAT_LINT_TOOLCHAIN"]).toBe(root);
            expect(calls[suite]?.options.env?.["MEERKAT_CLI"]).toBe(`${bin}/meerkat`);
          } else {
            expect(suite).toBe(-1);
          }
        }),
    );
  }
});

Testing.effect("Swift must link the same archive whose bindings the generator checks", () =>
  Effect.gen(function* () {
    const { root, bin, records, report, fs } = yield* fixture;
    const spawner = ScriptedSpawner.make(() => ({ stdout: records }));
    const library = yield* cargoBuild(root, request, { report, env: {} }).pipe(
      Effect.provide(spawner.layer),
    );
    const model = { directory: bin, library: library.name };
    yield* linkedRuntime(model, library);
    const absent = { ...model, library: "another" };
    expect(yield* Effect.isFailure(linkedRuntime(absent, library))).toBe(true);
    yield* fs.writeFileString(`${bin}/lib${library.name}.dylib`, "stale");
    expect(yield* Effect.isFailure(linkedRuntime(model, library))).toBe(true);
  }),
);

Testing.effect("assembly-only rejects signing and replacement before requesting tools", () =>
  Effect.gen(function* () {
    const root = yield* Testing.temporaryDirectory;
    const app = `${root}/Meerkat.app`;
    const base = {
      assembleOnly: true,
      output: Option.some(app),
      install: false,
      identity: Option.none<string>(),
      installDestination: Option.none<string>(),
    };
    expect(yield* bundleOptions(base, false)).toEqual({ kind: "assemble", output: app });
    const spawner = ScriptedSpawner.make(() => Effect.die("No native work expected"));
    const invalid = [
      { install: true },
      { identity: Option.some("-") },
      { installDestination: Option.some(app) },
      { assembleOnly: false },
      { output: Option.none<string>() },
      { output: Option.some(root) },
    ];
    for (const flags of invalid) {
      const run = buildMeerkat({ ...base, ...flags }).pipe(Effect.provide(spawner.layer));
      expect(yield* Effect.flip(run)).toMatchObject({ _tag: "InvalidPackage" });
    }
    expect(yield* Effect.isFailure(bundleOptions(base, true))).toBe(true);
    expect(spawner.spawns).toHaveLength(0);
    const deploy = {
      ...base,
      assembleOnly: false,
      output: Option.none<string>(),
      identity: Option.some("-"),
    };
    expect(yield* bundleOptions(deploy, false)).toEqual({
      kind: "sign",
      flags: ["--identity", "-"],
    });
  }),
);

Testing.effect("pre-signing assembly never inherits ambient signing or notary settings", () =>
  Effect.gen(function* () {
    const root = yield* Testing.temporaryDirectory;
    const output = `${root}/Meerkat.app`;
    const worker = ScriptedSpawner.make(() => ({}));
    const settings = ConfigProvider.fromEnvRecord({
      PATH: "/usr/bin",
      MEERKAT_SIGNING_IDENTITY: "unused",
      MEERKAT_NOTARY_ISSUER: "unused",
    });
    yield* runBundler(root, ["bundle"], { kind: "assemble", output }).pipe(
      Effect.provide(worker.layer),
      Effect.provide(ConfigProvider.layer(settings)),
    );
    expect(worker.spawns).toHaveLength(1);
    expect(worker.spawns[0]).toMatchObject({
      command: "bundle",
      args: ["--assemble-only", "--output", output],
      options: { extendEnv: false },
    });
    expect(worker.spawns[0]?.options.env).toEqual({ PATH: "/usr/bin" });
  }),
);
