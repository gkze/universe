/**
 * Tangram package entrypoint for `@universe/tangram`.
 *
 * Exercises the programmatically generated full Effect 4 public API surface
 * (`Effect`, `Schema`, `Option`, `Match`, `Context`, `Layer`, `pipe`) running
 * natively inside Tangram's content-addressed build runtime via `src/tg.tg.ts`,
 * with `Schema.fromJsonString` codecs for all JSON boundaries.
 */
import { Effect, Match, Option, Schema, pipe } from "./src/generated/effect.tg.ts";
import {
  checkPackage,
  checkSingleFileEffect,
  extractMermaidFiles,
  runLuaUnitTestEffect,
  type CheckTools,
} from "./src/graph.tg.ts";
import {
  ManifestJson,
  ManifestSchema,
  ManifestSummaryJson,
  ReceiptJson,
  VerifyResultJson,
  type ManifestInput,
  type PackageMetadata,
} from "./src/schemas.tg.ts";
import * as Tg from "./src/tg.tg.ts";
import source from "." with { type: "directory" };

export { defaultCheckTools, defaultLuaUnitTools } from "./src/generated/tools.tg.ts";
export {
  checkMermaidDiagram,
  checkMermaidMarkdown,
  checkOxlintPackage,
  checkQuintFile,
  checkTsPackage,
  runBunTest,
  runNodeTest,
  type BunTestArg,
  type MermaidDiagramArg,
  type NodeTestArg,
  type OxlintPackageCheckArg,
  type QuintFileArg,
  type TsPackageCheckArg,
} from "./src/ecosystems.tg.ts";
export {
  checkFiles,
  checkFilesEffect,
  checkPackage,
  checkSingleFile,
  checkSingleFileEffect,
  extractMermaidBlocks,
  extractMermaidFiles,
  runLuaUnitTest,
  runLuaUnitTestEffect,
  testLuaPackage,
  type CheckTools,
  type LuaUnitTools,
} from "./src/graph.tg.ts";
export { PackageMetadataSchema, type PackageMetadata } from "./src/schemas.tg.ts";

export const metadata: PackageMetadata = {
  name: "universe-tangram",
  version: "0.1.0",
};

const defaultManifest: ManifestInput = {
  name: metadata.name,
  version: metadata.version,
  entries: [
    { path: "README.txt", contents: "Built with Effect 4 inside Tangram.\n" },
    { path: "VERSION", contents: `${metadata.version}\n` },
  ],
};

/** Per-boundary check target for `packages/tangram`. */
export const check = (tools: CheckTools = {}): Promise<tg.Directory> =>
  checkPackage({ name: metadata.name, source, tools });

/**
 * Decode a manifest with Effect `Schema`, materialize every entry as a
 * content-addressed `tg.File` concurrently, compute a SHA-256 digest of the
 * canonical manifest JSON, and assemble the resulting `tg.Directory`.
 */
export const buildManifest = (input: unknown = defaultManifest): Promise<tg.Directory> =>
  Tg.runTarget(
    Effect.gen(function* () {
      const manifest = yield* Schema.decodeUnknownEffect(ManifestSchema)(input);
      const files = yield* Effect.forEach(
        manifest.entries,
        (entry) =>
          Effect.gen(function* () {
            const file = yield* Tg.file(entry.contents);
            return [entry.path, file] as const;
          }),
        { concurrency: "unbounded" },
      );

      const summaryJson = `${yield* Schema.encodeEffect(ManifestJson)(manifest)}\n`;
      const digest = yield* Tg.checksum(summaryJson, "sha256");
      const withDigest = yield* Schema.encodeEffect(ManifestSummaryJson)({
        ...manifest,
        sha256: digest,
      });
      const summaryFile = yield* Tg.file(`${withDigest}\n`);

      return yield* Tg.directory({
        "manifest.json": summaryFile,
        ...Object.fromEntries(files),
      });
    }),
  );

/** Default Tangram target: builds the default Effect-validated manifest directory. */
export default (): Promise<tg.Directory> => buildManifest(defaultManifest);

/**
 * Verify that `TgMemory` executes `checkSingleFileEffect`, `runLuaUnitTestEffect`,
 * `extractMermaidFiles`, and `CommandFailedError` cleanly without spawning processes.
 */
const verifyMemoryLayer = Effect.gen(function* () {
  const { layer, state } = Tg.makeTgMemory();
  const okProgram = Effect.gen(function* () {
    const tool = yield* Tg.file("fake-bin");
    const target = yield* Tg.file("key = 1\n");
    const receiptFile = yield* checkSingleFileEffect({
      tool,
      toolName: "tombi",
      file: target,
      filename: "sample.toml",
      argsBefore: ["lint"],
      argsAfter: [],
    });
    const receiptText = yield* Tg.fileText(receiptFile);
    const decodedReceipt = yield* Schema.decodeUnknownEffect(ReceiptJson)(receiptText.trim());
    const pkgDir = yield* Tg.directory({});
    yield* runLuaUnitTestEffect({
      luajit: tool,
      luaunit: target,
      packageDir: pkgDir,
      testRelPath: "tests/sample_test.lua",
    });
    const md = yield* Tg.file("Intro\n```mermaid\ngraph LR\n  A --> B\n```\n");
    const diagrams = yield* extractMermaidFiles(md);
    return (
      decodedReceipt.ok &&
      decodedReceipt.tool === "tombi" &&
      decodedReceipt.target === "sample.toml" &&
      diagrams.length === 1
    );
  });
  const passed = yield* Effect.provide(okProgram, layer);

  const failing = Tg.makeTgMemory({
    onExecCommand: (command) =>
      Effect.fail(new Tg.CommandFailedError({ command, cause: "simulated exit 1" })),
  });
  const caughtCommandFailure = yield* Effect.provide(
    Tg.execCommand("boom", { executable: "/bin/false" }),
    failing.layer,
  ).pipe(
    Effect.map(() => false),
    Effect.catchTag("CommandFailedError", (err) => Effect.succeed(err.command === "boom")),
  );

  return passed && caughtCommandFailure && state.commands.length === 2;
});

/**
 * End-to-end self-test target run by `hk` (`tangram-verify`) to prove the full
 * generated Effect 4 API (`Effect`, `Schema`, `Option`, `Match`, `TgService`,
 * `TgLive`, `TgMemory`) type-checks and executes cleanly inside Tangram.
 */
export const verify = (): Promise<tg.File> =>
  Tg.runTarget(
    Effect.gen(function* () {
      const rejected = yield* Schema.decodeUnknownEffect(ManifestSchema)({
        name: 42,
      }).pipe(
        Effect.map(() => false),
        Effect.catch(() => Effect.succeed(true)),
      );

      const label = pipe(
        Option.fromNullishOr(metadata.name),
        Option.getOrElse(() => "unknown"),
      );

      const statusTag = Match.value(rejected).pipe(
        Match.when(true, () => "verified"),
        Match.when(false, () => "failed"),
        Match.exhaustive,
      );

      const memoryLayerVerified = yield* verifyMemoryLayer;

      const dir = yield* Effect.tryPromise({
        try: () => buildManifest(defaultManifest),
        catch: (cause) => new Tg.TangramError({ operation: "buildManifest", cause }),
      });

      const manifestRaw = yield* Effect.tryPromise({
        try: () => dir.get("manifest.json"),
        catch: (cause) => new Tg.TangramError({ operation: "dir.get", cause }),
      });
      const manifestEntry = yield* Tg.expectFile(manifestRaw);

      const encoded = yield* Schema.encodeEffect(VerifyResultJson)({
        ok: statusTag === "verified" && memoryLayerVerified,
        label,
        schemaRejectionVerified: rejected,
        memoryLayerVerified,
        manifestFileId: manifestEntry.id,
      });
      return yield* Tg.file(`${encoded}\n`);
    }),
  );
