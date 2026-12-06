/**
 * Pattern 1 — Immutable `node_modules` / tool-layer Tangram targets for
 * JS/TS/Quint/Mermaid ecosystems:
 *
 * - `checkTsPackage`: per-package `tsrs --noEmit --fast` with immutable
 *   `node_modules` and only that package + its declared workspace deps.
 * - `checkOxlintPackage`: per-package type-aware `oxlint --max-warnings 0`
 *   with immutable `node_modules`, `tsrs-lint`, `.oxlintrc.json`, and
 *   `@universe/oxlint-plugin`.
 * - `runNodeTest` / `runBunTest`: per-test-file sandboxed JS/TS test execution.
 * - `checkQuintFile`: per-`.qnt`-file `quint typecheck` and `quint run --backend=typescript`.
 * - `checkMermaidDiagram` / `checkMermaidMarkdown`: per-diagram `mmdc` rendering
 *   keyed ONLY on the extracted diagram block (prose edits never invalidate caches).
 *
 * Rust (`cargo`) and Swift (`swift`) intentionally stay on their host-native
 * artifact caches (`target/`, `.build/`) rather than duplicating compiler
 * layers in Tangram (see `docs/decisions.md`).
 */
import { Effect } from "./generated/effect.tg.ts";
import type * as EffectTypes from "./generated/types/Effect.tg.ts";
import { emitReceipt, extractMermaidFiles } from "./graph.tg.ts";
import * as Tg from "./tg.tg.ts";

// ---------------------------------------------------------------------------
// Pattern 1: Immutable node_modules & tool-layer targets
// ---------------------------------------------------------------------------

/** Argument for a sandboxed per-package `tsrs` type-check. */
export type TsPackageCheckArg = {
  readonly tsrsDir: tg.Directory;
  readonly nodeModules: tg.Directory;
  readonly rootTsconfig: tg.File;
  readonly rootPackageJson: tg.File;
  readonly packageName: string;
  readonly packageDir: tg.Directory;
  readonly packageNodeModules?: tg.Directory;
  readonly workspaceDeps?: Record<string, tg.Directory>;
  readonly workspaceDepNodeModules?: Record<string, tg.Directory>;
};

const withNodeModules = (
  dir: tg.Directory,
  nm?: tg.Directory,
): EffectTypes.Effect<tg.Directory, Tg.TangramError, Tg.TgShape> =>
  nm === undefined ? Effect.succeed(dir) : Tg.directory(dir, { node_modules: nm });

const assembleWorkspaceDir = (arg: {
  readonly nodeModules: tg.Directory;
  readonly rootPackageJson: tg.File;
  readonly rootTsconfig?: tg.File;
  readonly oxlintConfig?: tg.File;
  readonly packageName: string;
  readonly packageDir: tg.Directory;
  readonly packageNodeModules?: tg.Directory;
  readonly workspaceDeps?: Record<string, tg.Directory>;
  readonly workspaceDepNodeModules?: Record<string, tg.Directory>;
}): EffectTypes.Effect<tg.Directory, Tg.TangramError, Tg.TgShape> =>
  Effect.gen(function* () {
    const pkgEntries: Record<string, tg.Artifact> = {
      [arg.packageName]: yield* withNodeModules(arg.packageDir, arg.packageNodeModules),
    };
    for (const [depName, depDir] of Object.entries(arg.workspaceDeps ?? {})) {
      if (depName === arg.packageName) {
        continue;
      }
      pkgEntries[depName] = yield* withNodeModules(depDir, arg.workspaceDepNodeModules?.[depName]);
    }
    const packagesDir = yield* Tg.directory(pkgEntries);
    const rootEntries: Record<string, tg.Artifact> = {
      node_modules: arg.nodeModules,
      "package.json": arg.rootPackageJson,
      packages: packagesDir,
      ...(arg.rootTsconfig !== undefined ? { "tsconfig.json": arg.rootTsconfig } : {}),
      ...(arg.oxlintConfig !== undefined ? { ".oxlintrc.json": arg.oxlintConfig } : {}),
    };
    return yield* Tg.directory(rootEntries);
  });

/**
 * Type-check a single TypeScript workspace package inside Tangram's sandbox
 * using an immutable `node_modules` layer + only that package and its declared
 * workspace dependencies.
 */
export const checkTsPackage = (arg: TsPackageCheckArg): Promise<tg.File> =>
  Tg.runTarget(
    Effect.gen(function* () {
      const ws = yield* assembleWorkspaceDir(arg);
      const tsconfigPath = yield* Tg.template(ws, "/packages/", arg.packageName, "/tsconfig.json");
      yield* Tg.execCommand(`tsrs:${arg.packageName}`, {
        executable: { artifact: arg.tsrsDir, path: "tsrs" },
        args: ["-p", tsconfigPath, "--noEmit", "--fast"],
      });
      return yield* emitReceipt("tsrs", arg.packageName);
    }),
  );

/** Argument for a sandboxed per-package type-aware `oxlint` check. */
export type OxlintPackageCheckArg = {
  readonly node: tg.File;
  readonly oxlintDir: tg.Directory;
  readonly oxlintCliRelPath: string;
  readonly tsrsDir: tg.Directory;
  readonly oxlintConfig: tg.File;
  readonly nodeModules: tg.Directory;
  readonly rootTsconfig: tg.File;
  readonly rootPackageJson: tg.File;
  readonly packageName: string;
  readonly packageDir: tg.Directory;
  readonly packageNodeModules?: tg.Directory;
  readonly workspaceDeps?: Record<string, tg.Directory>;
  readonly workspaceDepNodeModules?: Record<string, tg.Directory>;
};

/**
 * Lint a single TypeScript workspace package inside Tangram's sandbox using
 * `oxlint --max-warnings 0` (type-aware via `tsrs --lint` + repo JS plugins)
 * against the immutable `node_modules` layer and only that package + its
 * declared workspace dependencies.
 */
export const checkOxlintPackage = (arg: OxlintPackageCheckArg): Promise<tg.File> =>
  Tg.runTarget(
    Effect.gen(function* () {
      const ws = yield* assembleWorkspaceDir(arg);
      const tsrsBin = yield* Tg.template(arg.tsrsDir, "/tsrs");
      const tsrsLintShim = yield* Tg.file({
        contents: '#!/bin/sh\nexec "$TSRS_BIN" --lint "$@"\n',
        executable: true,
      });
      const cliPath = yield* Tg.template(arg.oxlintDir, "/", arg.oxlintCliRelPath);
      const nodePath = yield* Tg.template(
        arg.oxlintDir,
        "/node_modules:",
        arg.oxlintDir,
        "/node_modules/.mise/node_modules",
      );
      const pkgRel = `packages/${arg.packageName}`;
      yield* Tg.execCommand(`oxlint:${arg.packageName}`, {
        executable: "/bin/sh",
        args: [
          "-c",
          'cd "$1" && shift && exec "$@"',
          "--",
          ws,
          arg.node,
          cliPath,
          "--max-warnings",
          "0",
          "--ignore-pattern",
          "**/node_modules/**",
          pkgRel,
        ],
        env: {
          HOME: "/tmp",
          TMPDIR: "/tmp",
          PATH: "/usr/bin:/bin",
          NODE_PATH: nodePath,
          TSRS_BIN: tsrsBin,
          OXLINT_TSGOLINT_PATH: tsrsLintShim,
        },
      });
      return yield* emitReceipt("oxlint", arg.packageName);
    }),
  );

/** Argument for a sandboxed per-test-file `node --test` execution. */
export type NodeTestArg = {
  readonly node: tg.File;
  readonly nodeModules: tg.Directory;
  readonly rootPackageJson: tg.File;
  readonly packageName: string;
  readonly packageDir: tg.Directory;
  readonly packageNodeModules?: tg.Directory;
  readonly testRelPath: string;
};

/** Run a single Node test file inside Tangram's sandbox against an immutable `node_modules` layer. */
export const runNodeTest = (arg: NodeTestArg): Promise<tg.File> =>
  Tg.runTarget(
    Effect.gen(function* () {
      const ws = yield* assembleWorkspaceDir(arg);
      const testPath = yield* Tg.template(ws, "/packages/", arg.packageName, "/", arg.testRelPath);
      yield* Tg.execCommand(`node-test:${arg.testRelPath}`, {
        executable: arg.node,
        args: ["--test", testPath],
        env: { HOME: "/tmp/home", TMPDIR: "/tmp", PATH: "/usr/bin:/bin" },
      });
      return yield* emitReceipt("node-test", arg.testRelPath);
    }),
  );

/** Argument for a sandboxed per-test-file `bun test` execution. */
export type BunTestArg = {
  readonly bun: tg.File;
  readonly nodeModules: tg.Directory;
  readonly rootPackageJson: tg.File;
  readonly packageName: string;
  readonly packageDir: tg.Directory;
  readonly packageNodeModules?: tg.Directory;
  readonly testRelPath: string;
  readonly workspaceDeps?: Record<string, tg.Directory>;
  readonly workspaceDepNodeModules?: Record<string, tg.Directory>;
  readonly extraPackageFiles?: Record<string, tg.File>;
};

/** Run a single Bun test file inside Tangram's sandbox against an immutable `node_modules` layer. */
export const runBunTest = (arg: BunTestArg): Promise<tg.File> =>
  Tg.runTarget(
    Effect.gen(function* () {
      const packageDir =
        arg.extraPackageFiles === undefined
          ? arg.packageDir
          : yield* Tg.directory(arg.packageDir, arg.extraPackageFiles);
      const ws = yield* assembleWorkspaceDir({ ...arg, packageDir });
      const testPath = yield* Tg.template(ws, "/packages/", arg.packageName, "/", arg.testRelPath);
      yield* Tg.execCommand(`bun-test:${arg.testRelPath}`, {
        executable: arg.bun,
        args: ["test", testPath],
        env: { HOME: "/tmp", TMPDIR: "/tmp", PATH: "/usr/bin:/bin" },
      });
      return yield* emitReceipt("bun-test", arg.testRelPath);
    }),
  );

/** Argument for a sandboxed per-file Quint check (`typecheck` or `run`). */
export type QuintFileArg = {
  readonly node: tg.File;
  readonly quintDir: tg.Directory;
  readonly cliRelPath: string;
  readonly file: tg.File;
  readonly filename: string;
  readonly mode: "typecheck" | "run";
};

/**
 * Type-check or model-check a single `.qnt` specification inside Tangram's
 * sandbox using mise's pinned `node` + immutable `quint` package directory.
 */
export const checkQuintFile = (arg: QuintFileArg): Promise<tg.File> =>
  Tg.runTarget(
    Effect.gen(function* () {
      const dir = yield* Tg.directory({ [arg.filename]: arg.file });
      const filePath = yield* Tg.template(dir, "/", arg.filename);
      const cliPath = yield* Tg.template(arg.quintDir, "/", arg.cliRelPath);
      const nodePath = yield* Tg.template(
        arg.quintDir,
        "/node_modules:",
        arg.quintDir,
        "/node_modules/.mise/node_modules",
      );
      const subArgs: Array<tg.Value> =
        arg.mode === "typecheck"
          ? [cliPath, "typecheck", filePath]
          : [
              cliPath,
              "run",
              "--backend=typescript",
              "--verbosity=1",
              "--max-samples=500",
              "--invariant=allInvariants",
              filePath,
            ];
      yield* Tg.execCommand(`quint-${arg.mode}:${arg.filename}`, {
        executable: arg.node,
        args: subArgs,
        env: { HOME: "/tmp", NODE_PATH: nodePath },
      });
      return yield* emitReceipt(`quint-${arg.mode}`, arg.filename);
    }),
  );

/** Argument for rendering a single extracted Mermaid diagram block in Tangram's sandbox. */
export type MermaidDiagramArg = {
  readonly node: tg.File;
  readonly mmdcDir: tg.Directory;
  readonly cliRelPath: string;
  readonly diagram: tg.File;
};

/**
 * Validate a single Mermaid diagram block inside Tangram's sandbox. Keyed ONLY
 * on the diagram contents, so prose edits in the parent Markdown file never
 * invalidate this cache node.
 */
export const checkMermaidDiagram = (arg: MermaidDiagramArg): Promise<tg.File> =>
  Tg.runTarget(
    Effect.gen(function* () {
      const pptrCfg = yield* Tg.file('{"args":["--no-sandbox"]}\n');
      const dir = yield* Tg.directory({ "diagram.mmd": arg.diagram, "puppeteer.json": pptrCfg });
      const inputPath = yield* Tg.template(dir, "/diagram.mmd");
      const pptrCfgPath = yield* Tg.template(dir, "/puppeteer.json");
      const cliPath = yield* Tg.template(arg.mmdcDir, "/", arg.cliRelPath);
      const puppeteerCache = yield* Tg.template(arg.mmdcDir, "/puppeteer");
      const nodePath = yield* Tg.template(
        arg.mmdcDir,
        "/node_modules:",
        arg.mmdcDir,
        "/node_modules/.mise/node_modules",
      );
      yield* Tg.execCommand("mmdc:diagram", {
        executable: arg.node,
        args: [
          cliPath,
          "--quiet",
          "-p",
          pptrCfgPath,
          "--input",
          inputPath,
          "--output",
          "/tmp/out.svg",
        ],
        env: {
          HOME: "/tmp",
          TMPDIR: "/tmp",
          NODE_PATH: nodePath,
          PUPPETEER_CACHE_DIR: puppeteerCache,
        },
      });
      return yield* emitReceipt("mmdc", "diagram.mmd");
    }),
  );

/**
 * Extract all ` ```mermaid ` blocks from a Markdown `tg.File` and validate each
 * diagram as its own memoized `checkMermaidDiagram` node concurrently.
 */
export const checkMermaidMarkdown = (arg: {
  readonly node: tg.File;
  readonly mmdcDir: tg.Directory;
  readonly cliRelPath: string;
  readonly markdown: tg.File;
}): Promise<tg.Directory> =>
  Tg.runTarget(
    Effect.gen(function* () {
      const diagrams = yield* extractMermaidFiles(arg.markdown);
      const receipts = yield* Effect.forEach(
        diagrams,
        (diagram, idx) =>
          Tg.buildTarget(checkMermaidDiagram, {
            node: arg.node,
            mmdcDir: arg.mmdcDir,
            cliRelPath: arg.cliRelPath,
            diagram,
          }).pipe(Effect.map((receipt) => [`diagram_${idx}.json`, receipt] as const)),
        { concurrency: "unbounded" },
      );
      return yield* Tg.directory(Object.fromEntries(receipts));
    }),
  );
