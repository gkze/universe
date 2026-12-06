/**
 * Fine-grained, content-addressed build & check graph primitives written in
 * Effect 4 over `TgService` (`src/tg.tg.ts`).
 *
 * - Every leaf action validates its configuration with Effect `Schema` and
 *   emits a `ReceiptJson`-encoded content-addressed receipt file.
 * - `checkPackage` and `testLuaPackage` power distributed per-boundary
 *   `packages/<pkg>/tangram.ts` and `apps/<app>/tangram.ts` modules.
 * - Pure Effect programs (`*Effect`) depend only on `TgService` (`R = TgShape`)
 *   so they can be tested with `Tg.makeTgMemory()` without a live daemon.
 */
import { Effect, Schema } from "./generated/effect.tg.ts";
import type * as EffectTypes from "./generated/types/Effect.tg.ts";
import type * as SchemaTypes from "./generated/types/Schema.tg.ts";
import { FileCheckMetaSchema, LuaUnitMetaSchema, ReceiptJson, type Receipt } from "./schemas.tg.ts";
import * as Tg from "./tg.tg.ts";

/** Argument for a single-file sandboxed check action. */
export type FileCheckArg = {
  readonly tool: tg.File;
  readonly toolName: string;
  readonly file: tg.File;
  readonly filename: string;
  readonly argsBefore: Array<string>;
  readonly argsAfter: Array<string>;
  readonly configFile?: tg.File;
  readonly configName?: string;
  readonly configFlag?: string;
};

/** Mise-pinned tool binaries and config files passed to distributed `check` targets. */
export type CheckTools = {
  readonly tombi?: tg.File;
  readonly tombiConfig?: tg.File;
  readonly stylua?: tg.File;
  readonly styluaConfig?: tg.File;
  readonly shfmt?: tg.File;
  readonly editorconfig?: tg.File;
  readonly pkl?: tg.File;
};

/** Mise-pinned LuaJIT + LuaUnit artifacts passed to distributed `test` targets. */
export type LuaUnitTools = {
  readonly luajit: tg.File;
  readonly luaunit: tg.File;
};

/** Encode and materialize a content-addressed `ReceiptJson` file for a leaf check/test. */
export const emitReceipt = (
  tool: string,
  target: string,
): EffectTypes.Effect<tg.File, Tg.TangramError | SchemaTypes.SchemaError, Tg.TgShape> =>
  Effect.gen(function* () {
    const receipt: Receipt = { ok: true, tool, target };
    const encoded = yield* Schema.encodeEffect(ReceiptJson)(receipt);
    return yield* Tg.file(`${encoded}\n`);
  });

/**
 * Pure Effect program for a single-file sandboxed check.
 * Requires `TgService` (`Tg.TgShape`) and validates metadata via `FileCheckMetaSchema`.
 */
export const checkSingleFileEffect = (
  arg: FileCheckArg,
): EffectTypes.Effect<
  tg.File,
  Tg.TangramError | Tg.CommandFailedError | SchemaTypes.SchemaError,
  Tg.TgShape
> =>
  Effect.gen(function* () {
    const meta = yield* Schema.decodeUnknownEffect(FileCheckMetaSchema)({
      toolName: arg.toolName,
      filename: arg.filename,
      argsBefore: arg.argsBefore,
      argsAfter: arg.argsAfter,
      ...(arg.configName !== undefined ? { configName: arg.configName } : {}),
      ...(arg.configFlag !== undefined ? { configFlag: arg.configFlag } : {}),
    });

    const entries: Record<string, tg.Artifact> = {
      [meta.filename]: arg.file,
    };
    if (
      arg.configFile !== undefined &&
      meta.configName !== undefined &&
      meta.configName !== meta.filename
    ) {
      entries[meta.configName] = arg.configFile;
    }
    const dir = yield* Tg.directory(entries);
    const filePath = yield* Tg.template(dir, "/", meta.filename);

    const cmdArgs: Array<tg.Value> = [...meta.argsBefore];
    if (arg.configFile !== undefined && meta.configName !== undefined) {
      const cfgPath = yield* Tg.template(dir, "/", meta.configName);
      if (meta.configFlag !== undefined) {
        cmdArgs.push(meta.configFlag, cfgPath);
      }
    }
    cmdArgs.push(filePath, ...meta.argsAfter);

    yield* Tg.execCommand(`${meta.toolName}:${meta.filename}`, {
      executable: arg.tool,
      args: cmdArgs,
    });

    return yield* emitReceipt(meta.toolName, meta.filename);
  });

/**
 * Run a mise-pinned binary directly inside Tangram's sandbox on a single
 * `tg.File` (and optional config `tg.File`), returning a content-addressed
 * `ReceiptJson` file.
 */
export const checkSingleFile = (arg: FileCheckArg): Promise<tg.File> =>
  Tg.runTarget(checkSingleFileEffect(arg));

/** Extract every fenced ```mermaid block from a Markdown document. */
export const extractMermaidBlocks = (markdown: string): Array<string> => {
  const blocks: Array<string> = [];
  const lines = markdown.split("\n");
  let inside = false;
  let current: Array<string> = [];

  for (const line of lines) {
    if (!inside && line.trimStart().startsWith("```mermaid")) {
      inside = true;
      current = [];
    } else if (inside && line.trimStart().startsWith("```")) {
      blocks.push(`${current.join("\n").trimEnd()}\n`);
      inside = false;
      current = [];
    } else if (inside) {
      current.push(line);
    }
  }
  return blocks;
};

/**
 * Extract all Mermaid diagram blocks from a Markdown `tg.File` as individual
 * content-addressed `tg.File`s so prose edits never invalidate diagram caches.
 */
export const extractMermaidFiles = (
  markdownFile: tg.File,
): EffectTypes.Effect<Array<tg.File>, Tg.TangramError, Tg.TgShape> =>
  Effect.gen(function* () {
    const text = yield* Tg.fileText(markdownFile);
    const blocks = extractMermaidBlocks(text);
    return yield* Effect.forEach(blocks, (block) => Tg.file(block), {
      concurrency: "unbounded",
    });
  });

/** Argument for fanning out per-file checks across a map of `relPath -> tg.File`. */
export type CheckFilesArg = {
  readonly tool: tg.File;
  readonly toolName: string;
  readonly files: Record<string, tg.File>;
  readonly argsBefore: Array<string>;
  readonly argsAfter: Array<string>;
  readonly configFile?: tg.File;
  readonly configName?: string;
  readonly configFlag?: string;
};

/**
 * Pure Effect program that fans out `checkSingleFile` across `relPath -> tg.File`
 * concurrently via `Tg.buildTarget`, memoizing each file independently.
 */
export const checkFilesEffect = (
  arg: CheckFilesArg,
): EffectTypes.Effect<tg.Directory, Tg.TangramError, Tg.TgShape> =>
  Effect.gen(function* () {
    const pairs = Object.entries(arg.files);
    const receipts = yield* Effect.forEach(
      pairs,
      ([relPath, file]) =>
        Effect.gen(function* () {
          const baseName = relPath.split("/").pop() ?? relPath;
          const checkArg: FileCheckArg = {
            tool: arg.tool,
            toolName: arg.toolName,
            file,
            filename: baseName,
            argsBefore: arg.argsBefore,
            argsAfter: arg.argsAfter,
            ...(arg.configFile !== undefined ? { configFile: arg.configFile } : {}),
            ...(arg.configName !== undefined ? { configName: arg.configName } : {}),
            ...(arg.configFlag !== undefined ? { configFlag: arg.configFlag } : {}),
          };
          const receipt = yield* Tg.buildTarget(checkSingleFile, checkArg);
          const safeKey = relPath.replaceAll("/", "__");
          return [safeKey, receipt] as const;
        }),
      { concurrency: "unbounded" },
    );

    return yield* Tg.directory(Object.fromEntries(receipts));
  });

/**
 * Fan out a per-file check across a map of `relPath -> tg.File` concurrently,
 * memoizing each file as its own `tg.build(checkSingleFile, ...)` node.
 */
export const checkFiles = (arg: CheckFilesArg): Promise<tg.Directory> =>
  Tg.runTarget(checkFilesEffect(arg));

/** Argument for running a single LuaUnit test file inside Tangram's sandbox. */
export type LuaUnitTestArg = {
  readonly luajit: tg.File;
  readonly luaunit: tg.File;
  readonly packageDir: tg.Directory;
  readonly testRelPath: string;
};

/**
 * Pure Effect program for a single LuaUnit test file inside Tangram's sandbox.
 * Requires `TgService` and validates metadata via `LuaUnitMetaSchema`.
 */
export const runLuaUnitTestEffect = (
  arg: LuaUnitTestArg,
): EffectTypes.Effect<
  tg.File,
  Tg.TangramError | Tg.CommandFailedError | SchemaTypes.SchemaError,
  Tg.TgShape
> =>
  Effect.gen(function* () {
    const meta = yield* Schema.decodeUnknownEffect(LuaUnitMetaSchema)({
      testRelPath: arg.testRelPath,
    });
    const testPath = yield* Tg.template(arg.packageDir, "/", meta.testRelPath);
    const luaUnitDir = yield* Tg.directory({ "luaunit.lua": arg.luaunit });
    const effectiveLuaPath = yield* Tg.template(
      arg.packageDir,
      "/lib/?.lua;",
      arg.packageDir,
      "/lib/?/init.lua;",
      luaUnitDir,
      "/?.lua;;",
    );
    yield* Tg.execCommand(`luaunit:${meta.testRelPath}`, {
      executable: arg.luajit,
      args: [testPath],
      env: { LUA_PATH: effectiveLuaPath },
    });
    return yield* emitReceipt("luaunit", meta.testRelPath);
  });

/**
 * Run a single LuaUnit test file inside Tangram's sandbox using mise's pinned
 * `luajit` binary + `luaunit.lua` + only that package's directory.
 */
export const runLuaUnitTest = (arg: LuaUnitTestArg): Promise<tg.File> =>
  Tg.runTarget(runLuaUnitTestEffect(arg));

const isExcluded = (rel: string, exclude: ReadonlyArray<string>): boolean =>
  exclude.some((prefix) => rel === prefix || rel.startsWith(`${prefix}/`));

const walkDirectory = (
  dir: tg.Directory,
  prefix: string,
  exclude: ReadonlyArray<string>,
): EffectTypes.Effect<Array<readonly [string, tg.File]>, Tg.TangramError> =>
  Effect.gen(function* () {
    const entries = yield* Effect.tryPromise({
      try: () => dir.entries,
      catch: (cause) => new Tg.TangramError({ operation: "tg.Directory.entries", cause }),
    });
    const collected: Array<readonly [string, tg.File]> = [];
    for (const [name, artifact] of Object.entries(entries)) {
      const rel = prefix.length === 0 ? name : `${prefix}/${name}`;
      if (isExcluded(rel, exclude)) {
        continue;
      }
      if (artifact instanceof tg.Directory) {
        const nested = yield* walkDirectory(artifact, rel, exclude);
        collected.push(...nested);
      } else if (artifact instanceof tg.File) {
        collected.push([rel, artifact] as const);
      }
    }
    return collected;
  });

type PackageCheckSuite = {
  readonly key: string;
  readonly toolName: string;
  readonly selectTool: (tools: CheckTools) => tg.File | undefined;
  readonly selectConfig?: (tools: CheckTools) => tg.File | undefined;
  readonly configName?: string;
  readonly configFlag?: string;
  readonly match: (rel: string) => boolean;
  readonly argsBefore: Array<string>;
};

const packageCheckSuites: ReadonlyArray<PackageCheckSuite> = [
  {
    key: "toml",
    toolName: "tombi",
    selectTool: (tools) => tools.tombi,
    selectConfig: (tools) => tools.tombiConfig,
    configName: "tombi.toml",
    match: (rel) => rel.endsWith(".toml") && rel !== "Cargo.toml" && !rel.endsWith("/Cargo.toml"),
    argsBefore: ["lint", "--offline", "--quiet"],
  },
  {
    key: "lua",
    toolName: "stylua",
    selectTool: (tools) => tools.stylua,
    selectConfig: (tools) => tools.styluaConfig,
    configName: "stylua.toml",
    configFlag: "--config-path",
    match: (rel) => rel.endsWith(".lua"),
    argsBefore: ["--check"],
  },
  {
    key: "shell",
    toolName: "shfmt",
    selectTool: (tools) => tools.shfmt,
    selectConfig: (tools) => tools.editorconfig,
    configName: ".editorconfig",
    match: (rel) => rel.endsWith(".sh") || rel.endsWith(".zsh"),
    argsBefore: ["-d"],
  },
  {
    key: "pkl",
    toolName: "pkl",
    selectTool: (tools) => tools.pkl,
    match: (rel) => rel.endsWith(".pkl"),
    argsBefore: ["eval"],
  },
];

/**
 * Declarative per-boundary check helper called by every `packages/<pkg>/tangram.ts`
 * and `apps/<app>/tangram.ts`. Relies on Tangram's built-in `.gitignore`
 * filtering on checkin; callers pass `exclude` only for tracked non-linted
 * subtrees (vendored code or mise lock digests).
 */
export const checkPackage = (arg: {
  readonly name: string;
  readonly source: tg.Directory;
  readonly tools?: CheckTools;
  readonly exclude?: ReadonlyArray<string>;
}): Promise<tg.Directory> =>
  Tg.runTarget(
    Effect.gen(function* () {
      const tools = arg.tools ?? {};
      const files = yield* walkDirectory(arg.source, "", arg.exclude ?? []);
      const out: Record<string, tg.Artifact> = {};

      for (const suite of packageCheckSuites) {
        const tool = suite.selectTool(tools);
        if (tool === undefined) {
          continue;
        }
        const matched = Object.fromEntries(files.filter(([rel]) => suite.match(rel)));
        if (Object.keys(matched).length === 0) {
          continue;
        }
        const configFile = suite.selectConfig?.(tools);
        out[suite.key] = yield* checkFilesEffect({
          tool,
          toolName: suite.toolName,
          files: matched,
          argsBefore: suite.argsBefore,
          argsAfter: [],
          ...(configFile !== undefined && suite.configName !== undefined
            ? {
                configFile,
                configName: suite.configName,
                ...(suite.configFlag !== undefined ? { configFlag: suite.configFlag } : {}),
              }
            : {}),
        });
      }

      return yield* Tg.directory(out);
    }),
  );

/**
 * Declarative per-boundary LuaUnit test helper called by `packages/mise-*\/tangram.ts`.
 * Discovers `tests/*_test.lua` (excluding `*_nvim_test.lua`) and memoizes each
 * test file inside Tangram's sandbox.
 */
export const testLuaPackage = (arg: {
  readonly name: string;
  readonly source: tg.Directory;
  readonly runtime?: LuaUnitTools | undefined;
}): Promise<tg.Directory> =>
  Tg.runTarget(
    Effect.gen(function* () {
      if (arg.runtime === undefined) {
        return yield* new Tg.TangramError({
          operation: "testLuaPackage",
          cause: "missing LuaUnitTools; run `mise run tangram:tools` first or pass -A",
        });
      }
      const runtime = arg.runtime;
      const files = yield* walkDirectory(arg.source, "", []);
      const testPaths = files
        .map(([rel]) => rel)
        .filter(
          (rel) =>
            rel.startsWith("tests/") &&
            rel.endsWith("_test.lua") &&
            !rel.endsWith("_nvim_test.lua"),
        );
      const receipts = yield* Effect.forEach(
        testPaths,
        (testRelPath) =>
          Tg.buildTarget(runLuaUnitTest, {
            luajit: runtime.luajit,
            luaunit: runtime.luaunit,
            packageDir: arg.source,
            testRelPath,
          }).pipe(Effect.map((receipt) => [testRelPath.replaceAll("/", "__"), receipt] as const)),
        { concurrency: "unbounded" },
      );
      return yield* Tg.directory(Object.fromEntries(receipts));
    }),
  );
