// Prove Blood-owned Sealed execution on three real macOS Seatbelt targets:
// 1. A hermetic fixture target with staged executable, modes, and symlinks.
// 2. A real Bun package build with staged node_modules and zero network access.
// 3. A mise-territory config and tool-bundle generator with cache invalidation.
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path, Schema, Stream } from "effect";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { expect } from "bun:test";

const privateMode = 0o700;
const timeout = "60 seconds";
const buildTimeoutMs = 30_000;
const mac = { execution: "MacOSARM64", target: "MacOSARM64" } as const;
const hex32 = /^[a-f0-9]{64}$/u;
const encoder = new TextEncoder();

const Hex32Schema = Schema.String.check(Schema.isPattern(hex32));
const NonNegIntSchema = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const ObjectRefSchema = Schema.Struct({ digest: Hex32Schema, length: NonNegIntSchema });
const ManifestEntrySchema = Schema.Struct({
  name: Schema.String,
  kind: Schema.Literals(["Bool", "Int", "Text", "File", "Directory", "Symlink"]),
  digest: Schema.String,
  length: NonNegIntSchema,
  executable: Schema.Boolean,
});
const DirectoryInnerSchema = Schema.Struct({
  digest: Hex32Schema,
  length: NonNegIntSchema,
  entries: Schema.Array(ManifestEntrySchema),
});
const SealedResultSchema = Schema.Struct({
  key_digest: Hex32Schema,
  value_hash: Hex32Schema,
  manifest: ObjectRefSchema,
  value: Schema.Struct({ Directory: DirectoryInnerSchema }),
  reused: Schema.Boolean,
  fingerprint: Schema.String,
  exit_code: Schema.Int,
});
const decodeResult = Schema.decodeEffect(Schema.fromJsonString(SealedResultSchema), {
  onExcessProperty: "error",
});

type StagedRef = { digest: string; length: number };

const sha256Hex = (bytes: Uint8Array): string => {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(bytes);
  return hasher.digest("hex");
};

const stageBytes = (root: string, content: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const bytes = encoder.encode(content);
    const digest = sha256Hex(bytes);
    yield* fs.writeFile(`${root}/sha256-${digest}`, bytes);
    return { digest, length: bytes.byteLength };
  });

const sha256File = (filePath: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return sha256Hex(yield* fs.readFile(filePath));
  });

const fileInput = (path: string, ref: StagedRef, executable = false) => ({
  path,
  kind: "File",
  digest: ref.digest,
  length: ref.length,
  executable,
  target: "",
});

const enginePath = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return yield* fs.realPath(path.resolve(import.meta.dir, "../.build/current/engine"));
});

const runSealed = (engine: string, root: string, request: unknown) => {
  const stdin = Stream.make(encoder.encode(JSON.stringify(request)));
  return Run.text(
    ChildProcess.make(engine, ["sealed-exec", root], { stdin, extendEnv: true }),
  ).pipe(Effect.flatMap(decodeResult));
};

const setupRoot = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.realPath(yield* Testing.temporaryDirectory);
  yield* fs.chmod(root, privateMode);
  const engine = yield* enginePath;
  yield* Run.text(ChildProcess.make(engine, ["pending", root], { stdin: "ignore" }));
  const bunPath = yield* fs.realPath(process.execPath);
  const bunDigest = yield* sha256File(bunPath);
  return { fs, root, engine, bunPath, bunDigest };
});

const bunRequest = (bunPath: string, bunDigest: string, fields: Record<string, unknown>) => ({
  semantics_version: 1,
  tool: { Executable: { path: bunPath, digest: bunDigest } },
  env: [{ key: "NO_COLOR", value: "1" }],
  read_only_grants: ["/System", "/usr/lib"],
  executable_grants: [],
  timeout_ms: buildTimeoutMs,
  platforms: mac,
  extra_trace: [],
  ...fields,
});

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
    const { root, engine } = yield* setupRoot;
    const tool = yield* stageBytes(root, fixtureScript);
    const data = yield* stageBytes(root, "fixture-payload-v1\n");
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
      platforms: mac,
      extra_trace: [],
    };
    const first = yield* runSealed(engine, root, req);
    const second = yield* runSealed(engine, root, req);
    expect({
      firstReused: first.reused,
      secondReused: second.reused,
      sameHash: first.value_hash === second.value_hash,
      seatbelt: first.fingerprint.startsWith("macos-seatbelt/v1:"),
    }).toEqual({ firstReused: false, secondReused: true, sameHash: true, seatbelt: true });
  }).pipe(Effect.timeout(timeout)),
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
    const { root, engine, bunPath, bunDigest } = yield* setupRoot;
    const inputs = [
      fileInput("build.ts", yield* stageBytes(root, bunBuildRunner)),
      fileInput("node_modules/fixture-math/index.ts", yield* stageBytes(root, bunDepSrc)),
      fileInput("package.json", yield* stageBytes(root, bunPkgJson)),
      fileInput("src/index.ts", yield* stageBytes(root, bunEntrySrc)),
    ];
    const req = bunRequest(bunPath, bunDigest, {
      operation: "m3-bun-package",
      arguments: ["run", "build.ts"],
      inputs,
      declared_outputs: [{ path: "dist/index.js", kind: "File" }],
    });
    const first = yield* runSealed(engine, root, req);
    const second = yield* runSealed(engine, root, req);
    const [bundleEntry] = first.value.Directory.entries;
    const bundlePath = `${root}/sha256-${bundleEntry?.digest}`;
    const bundleOut = yield* Run.text(
      ChildProcess.make(bunPath, ["run", bundlePath], { stdin: "ignore" }),
    );
    expect({
      firstReused: first.reused,
      secondReused: second.reused,
      sameHash: first.value_hash === second.value_hash,
      output: bundleOut.trim(),
    }).toEqual({ firstReused: false, secondReused: true, sameHash: true, output: "sum=42" });
  }).pipe(Effect.timeout(timeout)),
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
    const { root, engine, bunPath, bunDigest } = yield* setupRoot;
    const gen = yield* stageBytes(root, miseGenScript);
    const cfg1 = yield* stageBytes(root, JSON.stringify({ symbol: "λ", version: "1.0.0" }));
    const cfg2 = yield* stageBytes(root, JSON.stringify({ symbol: "❯", version: "2.0.0" }));
    const makeReq = (cfg: StagedRef) =>
      bunRequest(bunPath, bunDigest, {
        operation: "m3-mise-config-gen",
        arguments: ["run", "gen.ts"],
        inputs: [fileInput("config.json", cfg), fileInput("gen.ts", gen)],
        declared_outputs: [{ path: "profile", kind: "Directory" }],
      });
    const r1 = yield* runSealed(engine, root, makeReq(cfg1));
    const r1Cached = yield* runSealed(engine, root, makeReq(cfg1));
    const r2 = yield* runSealed(engine, root, makeReq(cfg2));
    expect({
      r1Reused: r1.reused,
      r1CachedReused: r1Cached.reused,
      r2Reused: r2.reused,
      invalidated: r1.value_hash !== r2.value_hash,
    }).toEqual({ r1Reused: false, r1CachedReused: true, r2Reused: false, invalidated: true });
  }).pipe(Effect.timeout(timeout)),
);
