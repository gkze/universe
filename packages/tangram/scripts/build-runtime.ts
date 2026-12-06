#!/usr/bin/env bun
/**
 * Programmatically discover the installed `effect` package's public API surface
 * (`package.json` + `dist/index.d.ts` + `dist/**\/*.d.ts`), bundle core Effect
 * + Tangram Web-API shims in-process via `Bun.build`, and emit:
 *
 * - `src/generated/effect.tg.js` — runtime bundle (`// @ts-nocheck`)
 * - `src/generated/types/**\/*.tg.ts` — mirrored upstream `.d.ts` modules
 * - `src/generated/effect.tg.ts` — generated facade binding every export to its
 *   exact upstream type
 *
 * Zero subprocesses are spawned.
 *
 * Usage: build-runtime.ts [--check]
 */
import * as Atomic from "@universe/effect-bun/Atomic";
import * as Script from "@universe/effect-bun/Script";
import { Command, Flag } from "effect/cli";
import { Console, Data, Effect, FileSystem, Path } from "effect";
import { assertDeclarationsFresh, assertFresh, mirrorDeclarations } from "#declarations";
import { decodePackageManifest, ensureToolsStub, parseBarrelExports, renderFacade } from "#surface";

export { StaleBundleError } from "#declarations";

/** Header prepended to the generated Tangram runtime bundle. */
export const bundleHeader = [
  "// @ts-nocheck",
  "// Generated in-process by `mise run tangram:build` (`packages/tangram/scripts/build-runtime.ts`).",
  "// Do not edit by hand; types are mirrored in `src/generated/effect.tg.ts`.",
  "",
].join("\n");

/** Raised when in-process `Bun.build` fails or produces no output artifact. */
export class BundleBuildError extends Data.TaggedError("BundleBuildError")<{
  readonly message: string;
}> {}

/**
 * Prepend the deterministic header and ensure a single trailing newline.
 * @param raw - Raw bundled JavaScript emitted by `Bun.build`.
 * @returns The formatted bundle with the `@ts-nocheck` header.
 */
export const formatBundle = (raw: string): string => `${bundleHeader}${raw.trimEnd()}\n`;

const resolveEffectRoot = Effect.fn("tangram.resolveEffectRoot")(function* () {
  const path = yield* Path.Path;
  const manifestPath = yield* Effect.tryPromise({
    // oxlint-disable-next-line typescript/promise-function-async -- Effect.tryPromise consumes the Promise directly; Effect code avoids async/await.
    try: () => Bun.resolve("effect/package.json", import.meta.dir),
    catch: (cause) =>
      new BundleBuildError({ message: `failed to resolve effect/package.json: ${String(cause)}` }),
  });
  return { manifestPath, rootDir: path.dirname(manifestPath) };
});

const readManifest = Effect.fn("tangram.readManifest")(function* (manifestPath: string) {
  const fs = yield* FileSystem.FileSystem;
  const raw = yield* fs.readFileString(manifestPath);
  return yield* decodePackageManifest(raw);
});

const bundleInProcess = Effect.fn("tangram.bundleInProcess")(function* (
  entry: string,
  root: string,
) {
  const result = yield* Effect.tryPromise({
    // oxlint-disable-next-line typescript/promise-function-async -- Effect.tryPromise consumes the Promise directly; Effect code avoids async/await.
    try: () =>
      Bun.build({
        entrypoints: [entry],
        root,
        target: "browser",
        format: "esm",
        minify: true,
      }),
    catch: (cause) => new BundleBuildError({ message: `Bun.build threw: ${String(cause)}` }),
  });
  if (!result.success) {
    const details = result.logs.map((log) => log.message).join("\n");
    return yield* new BundleBuildError({ message: `Bun.build failed:\n${details}` });
  }
  const [artifact] = result.outputs;
  if (artifact === undefined) {
    return yield* new BundleBuildError({ message: "Bun.build emitted no output artifact" });
  }
  const raw = yield* Effect.tryPromise({
    // oxlint-disable-next-line typescript/promise-function-async -- Effect.tryPromise consumes the Promise directly; Effect code avoids async/await.
    try: () => artifact.text(),
    catch: (cause) =>
      new BundleBuildError({ message: `failed to read Bun.build output: ${String(cause)}` }),
  });
  return formatBundle(raw);
});

const prepareOutputs = Effect.fn("tangram.prepareOutputs")(function* (packageDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { manifestPath, rootDir } = yield* resolveEffectRoot();
  const manifest = yield* readManifest(manifestPath);
  const distDir = path.join(rootDir, "dist");
  const indexDts = yield* fs.readFileString(path.join(distDir, "index.d.ts"));
  const surface = parseBarrelExports(indexDts);
  const bundleText = yield* bundleInProcess(
    path.join(packageDir, "src", "effect-bundle.ts"),
    packageDir,
  );
  const facadeText = renderFacade(manifest.version, surface);
  return {
    version: manifest.version,
    exportCount: surface.namespaces.length + surface.values.length,
    distDir,
    bundleText,
    facadeText,
  };
});

/** Generate `src/generated/{effect.tg.js,effect.tg.ts,types/**}` in-process. */
export const buildRuntime = Effect.fn("tangram.buildRuntime")(function* (packageDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { version, exportCount, distDir, bundleText, facadeText } =
    yield* prepareOutputs(packageDir);
  const generatedDir = path.join(packageDir, "src", "generated");
  yield* fs.makeDirectory(generatedDir, { recursive: true });

  const mirroredCount = yield* mirrorDeclarations(distDir, path.join(generatedDir, "types"));
  yield* Atomic.replace(path.join(generatedDir, "effect.tg.js"), (tmp) =>
    fs.writeFileString(tmp, bundleText),
  );
  yield* Atomic.replace(path.join(generatedDir, "effect.tg.ts"), (tmp) =>
    fs.writeFileString(tmp, facadeText),
  );
  yield* ensureToolsStub(generatedDir);

  return { version, exportCount, mirroredCount };
});

/** Verify `src/generated/{effect.tg.js,effect.tg.ts,types/**}` are current. */
export const checkRuntime = Effect.fn("tangram.checkRuntime")(function* (packageDir: string) {
  const path = yield* Path.Path;
  const { version, exportCount, distDir, bundleText, facadeText } =
    yield* prepareOutputs(packageDir);
  const generatedDir = path.join(packageDir, "src", "generated");
  yield* assertFresh(path.join(generatedDir, "effect.tg.js"), bundleText);
  yield* assertFresh(path.join(generatedDir, "effect.tg.ts"), facadeText);
  yield* assertDeclarationsFresh(distDir, path.join(generatedDir, "types"));
  return { version, exportCount };
});

const checkFlag = Flag.Boolean("check").pipe(
  Flag.withAlias("c"),
  Flag.withDefault(false),
  Flag.withDescription("Verify generated Effect runtime and facade match without writing"),
);

const command = Command.make("build-runtime", { check: checkFlag }, ({ check }) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const packageDir = path.resolve(import.meta.dir, "..");
    if (check) {
      yield* checkRuntime(packageDir);
      return;
    }
    const result = yield* buildRuntime(packageDir);
    yield* Console.log(
      `tangram: generated effect@${result.version} (${result.exportCount} exports, ${result.mirroredCount} declaration modules)`,
    );
  }),
).pipe(
  Command.withDescription(
    "Generate Tangram Effect runtime bundle and full upstream type facade in-process",
  ),
);

Script.main(import.meta, command);
