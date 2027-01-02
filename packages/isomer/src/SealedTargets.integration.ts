// Prove Blood-owned Sealed execution on three real macOS Seatbelt targets:
// 1. A hermetic fixture target with staged executable, modes, and symlinks.
// 2. A real Bun package build with staged node_modules and zero network access.
// 3. A mise-territory config and tool-bundle generator with cache invalidation.
import * as Testing from "effected/bun/testing";
import {
  buildTimeoutMs,
  fileInput,
  macPlatform,
  makeBunRequest,
  resolveBloodToolchain,
  sealedTimeout,
  setupSealedRoot,
  stageBytes,
} from "#SealedFixture";
import { ChildProcess } from "effect/process";
import { Effect } from "effect";
import { Run } from "effected/commands/Run";
import type { StagedRef } from "#SealedFixture";
import { expect } from "bun:test";

const fixtureScript = [
  "#!/bin/sh",
  'mkdir -p "$ISOMER_OUT/artifact/bin"',
  'cat "$ISOMER_IN/data.txt" > "$ISOMER_OUT/artifact/data.txt"',
  String.raw`printf "#!/bin/sh\necho hermetic\n" > "$ISOMER_OUT/artifact/bin/run"`,
  'chmod 700 "$ISOMER_OUT/artifact/bin/run"',
  'ln -s bin/run "$ISOMER_OUT/artifact/current"',
].join("\n");

Testing.effect("Target 1: hermetic fixture target builds in Seatbelt and hits cache", () =>
  Effect.gen(function* () {
    const trial = yield* setupSealedRoot;
    const tool = yield* stageBytes(trial.root, fixtureScript);
    const data = yield* stageBytes(trial.root, "fixture-payload-v1\n");
    const req = {
      operation: "m3-hermetic-fixture",
      semantics_version: 1,
      tool: { Staged: { relative_path: "bin/build" } },
      arguments: [],
      env: [],
      inputs: [fileInput("bin/build", tool, true), fileInput("data.txt", data)],
      read_only_grants: ["/System", "/usr/lib"],
      executable_grants: ["/bin", "/usr/bin"],
      declared_outputs: [{ path: "artifact", kind: "Directory" }],
      timeout_ms: buildTimeoutMs,
      platforms: macPlatform,
      extra_trace: [],
    };
    const first = yield* trial.run(req);
    const second = yield* trial.run(req);
    const [art] = first.value.Directory.entries;
    const manifestJson = yield* trial.fs.readFileString(`${trial.root}/sha256-${art?.digest}`);
    expect({
      firstReused: first.reused,
      secondReused: second.reused,
      sameHash: first.value_hash === second.value_hash,
      seatbelt: first.fingerprint.startsWith("macos-seatbelt/v1:"),
      hasLink: manifestJson.includes('"target":"bin/run"'),
    }).toEqual({
      firstReused: false,
      secondReused: true,
      sameHash: true,
      seatbelt: true,
      hasLink: true,
    });
  }).pipe(Effect.timeout(sealedTimeout)),
);

const bunPkgJson = JSON.stringify({ name: "@fixture/app", type: "module" });
const bunDepSrc = "export const add = (a: number, b: number): number => a + b;\n";
const bunEntrySrc = [
  'import { add } from "fixture-math";',
  'console.log("sum=" + String(add(20, 22)));',
].join("\n");
const bunBuildRunner = [
  'const inDir = process.env["ISOMER_IN"] ?? "";',
  'const outDir = process.env["ISOMER_OUT"] ?? "";',
  'const res = await Bun.build({ entrypoints: [inDir + "/src/index.ts"], outdir: outDir + "/dist", target: "bun" });',
  "if (!res.success) { process.exit(1); }",
].join("\n");

Testing.effect("Target 2: real Bun package with staged deps bundles offline in Seatbelt", () =>
  Effect.gen(function* () {
    const trial = yield* setupSealedRoot;
    const inputs = [
      fileInput("build.ts", yield* stageBytes(trial.root, bunBuildRunner)),
      fileInput("node_modules/fixture-math/index.ts", yield* stageBytes(trial.root, bunDepSrc)),
      fileInput("package.json", yield* stageBytes(trial.root, bunPkgJson)),
      fileInput("src/index.ts", yield* stageBytes(trial.root, bunEntrySrc)),
    ];
    const req = makeBunRequest(trial.bunPath, trial.bunDigest, {
      operation: "m3-bun-package",
      arguments: ["run", "build.ts"],
      inputs,
      declared_outputs: [{ path: "dist/index.js", kind: "File" }],
    });
    const first = yield* trial.run(req);
    const second = yield* trial.run(req);
    const [bundleEntry] = first.value.Directory.entries;
    const bundlePath = `${trial.root}/sha256-${bundleEntry?.digest}`;
    const bundleOut = yield* Run.text(
      ChildProcess.make(trial.bunPath, ["run", bundlePath], { stdin: "ignore" }),
    );
    expect({
      firstReused: first.reused,
      secondReused: second.reused,
      sameHash: first.value_hash === second.value_hash,
      output: bundleOut.trim(),
    }).toEqual({ firstReused: false, secondReused: true, sameHash: true, output: "sum=42" });
  }).pipe(Effect.timeout(sealedTimeout)),
);

const miseGenScript = [
  'import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";',
  'const inDir = process.env["ISOMER_IN"] ?? "";',
  'const outDir = process.env["ISOMER_OUT"] ?? "";',
  'const cfg = JSON.parse(readFileSync(inDir + "/config.json", "utf8")) as { symbol: string; version: string };',
  'mkdirSync(outDir + "/profile/bin", { recursive: true });',
  String.raw`writeFileSync(outDir + "/profile/starship.toml", "format = \"" + cfg.symbol + " $directory\"\n");`,
  String.raw`writeFileSync(outDir + "/profile/bin/tool-shim", "#!/bin/sh\necho " + cfg.version + "\n");`,
  'chmodSync(outDir + "/profile/bin/tool-shim", 0o700);',
  'symlinkSync("bin/tool-shim", outDir + "/profile/current");',
].join("\n");

Testing.effect("Target 3: mise-territory config and tool bundle generation in Seatbelt", () =>
  Effect.gen(function* () {
    const trial = yield* setupSealedRoot;
    const [gen, cfg1, cfg2] = yield* Effect.all([
      stageBytes(trial.root, miseGenScript),
      stageBytes(trial.root, JSON.stringify({ symbol: "λ", version: "1.0.0" })),
      stageBytes(trial.root, JSON.stringify({ symbol: "❯", version: "2.0.0" })),
    ]);
    const makeReq = (cfg: StagedRef) =>
      makeBunRequest(trial.bunPath, trial.bunDigest, {
        operation: "m3-mise-config-gen",
        arguments: ["run", "gen.ts"],
        inputs: [fileInput("config.json", cfg), fileInput("gen.ts", gen)],
        declared_outputs: [{ path: "profile", kind: "Directory" }],
      });
    const r1 = yield* trial.run(makeReq(cfg1));
    const r1Cached = yield* trial.run(makeReq(cfg1));
    const r2 = yield* trial.run(makeReq(cfg2));
    const [prof] = r1.value.Directory.entries;
    const profManifest = yield* trial.fs.readFileString(`${trial.root}/sha256-${prof?.digest}`);
    expect({
      r1Reused: r1.reused,
      r1CachedReused: r1Cached.reused,
      r2Reused: r2.reused,
      invalidated: r1.value_hash !== r2.value_hash,
      hasConfigAndLink:
        profManifest.includes('"name":"starship.toml"') &&
        profManifest.includes('"target":"bin/tool-shim"'),
    }).toEqual({
      r1Reused: false,
      r1CachedReused: true,
      r2Reused: false,
      invalidated: true,
      hasConfigAndLink: true,
    });
  }).pipe(Effect.timeout(sealedTimeout)),
);

const bloodPackageManifest = [
  "Package {",
  '    name: "sealedfixture"',
  '    version: "0.1.0"',
  '    src: "src"',
  "}",
  "",
].join("\n");

const bloodSource = (lhs: string, rhs: string, sum: string) =>
  [
    "namespace sealedfixture",
    "",
    "fn add(a: i64, b: i64) -> i64 { a + b }",
    "",
    'test "add works" {',
    `    assert add(${lhs}, ${rhs}) == ${sum}`,
    "}",
    "",
  ].join("\n");

const bloodRunnerScript = [
  "#!/bin/sh",
  "set -eu",
  'mkdir -p "$ISOMER_TMP/db"',
  'HOME="$ISOMER_TMP" XDG_CACHE_HOME="$ISOMER_TMP/cache" "$BLOOD_BIN" --db "$ISOMER_TMP/db" test sealedfixture --engine vm > "$ISOMER_OUT/report.txt" 2>&1',
].join("\n");

const makeBloodVmRequest = (
  blood: { readonly bloodPath: string; readonly stdStoreFiles: readonly string[] },
  staged: { readonly runner: StagedRef; readonly pkg: StagedRef; readonly src: StagedRef },
) => ({
  operation: "m5-blood-vm-test",
  semantics_version: 1,
  tool: { Staged: { relative_path: "bin/run-blood" } },
  arguments: [],
  env: [
    { key: "BLOOD_BIN", value: blood.bloodPath },
    { key: "NO_COLOR", value: "1" },
  ],
  inputs: [
    fileInput("bin/run-blood", staged.runner, true),
    fileInput("package.blood", staged.pkg),
    fileInput("src/math.blood", staged.src),
  ],
  read_only_grants: ["/System", "/usr/lib", ...blood.stdStoreFiles],
  executable_grants: ["/bin", "/usr/bin", blood.bloodPath],
  declared_outputs: [{ path: "report.txt", kind: "File" }],
  timeout_ms: buildTimeoutMs,
  platforms: macPlatform,
  extra_trace: [],
});

Testing.effect("Target 4: real Blood package tests run offline in Seatbelt and hit cache", () =>
  Effect.gen(function* () {
    const trial = yield* setupSealedRoot;
    const blood = yield* resolveBloodToolchain;
    const [runner, pkg, srcV1, srcV2] = yield* Effect.all([
      stageBytes(trial.root, bloodRunnerScript),
      stageBytes(trial.root, bloodPackageManifest),
      stageBytes(trial.root, bloodSource("20", "22", "42")),
      stageBytes(trial.root, bloodSource("20", "23", "43")),
    ]);
    const r1 = yield* trial.run(makeBloodVmRequest(blood, { runner, pkg, src: srcV1 }));
    const r1Cached = yield* trial.run(makeBloodVmRequest(blood, { runner, pkg, src: srcV1 }));
    const r2 = yield* trial.run(makeBloodVmRequest(blood, { runner, pkg, src: srcV2 }));
    const [repEntry] = r1.value.Directory.entries;
    const report = yield* trial.fs.readFileString(`${trial.root}/sha256-${repEntry?.digest}`);
    expect({
      r1Reused: r1.reused,
      r1CachedReused: r1Cached.reused,
      r2Reused: r2.reused,
      differentDigest: r1.key_digest !== r2.key_digest,
      sameOutput: r1.value_hash === r2.value_hash,
      passed: report.includes("add works") || report.includes("1 passed"),
    }).toEqual({
      r1Reused: false,
      r1CachedReused: true,
      r2Reused: false,
      differentDigest: true,
      sameOutput: true,
      passed: true,
    });
  }).pipe(Effect.timeout(sealedTimeout)),
);
