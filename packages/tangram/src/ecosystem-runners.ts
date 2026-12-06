/**
 * Host-side Effect runners for Pattern 1 Tangram-sandboxed ecosystem targets:
 * - Per-package `tsrs` (`checkTsPackage`) with immutable `node_modules`
 * - Per-package type-aware `oxlint` (`checkOxlintPackage`) with immutable `node_modules`
 * - Per-test-file `bun test` (`runBunTest`) and `node --test` (`runNodeTest`)
 * - Per-file `quint typecheck` + `quint run` (`checkQuintFile`)
 * - Per-diagram Mermaid (`checkMermaidMarkdown` -> `checkMermaidDiagram`)
 */
import * as Subprocess from "@universe/effect-bun/Subprocess";
import { Effect, FileSystem, Option, Path } from "effect";
import { buildTargetCli, checkinMiseBinary, checkinOverSocket } from "#client";
import { checkinMiseDir, resolveMiseCliRelPath } from "#suites";
import { encodeTangramValue, tgRef } from "#tangram-arg";
import type { TangramArgValue } from "#tangram-arg";
import type { TangramClient } from "#client";
import { effectBunConsumers } from "#dag";

/** Shared immutable workspace artifact IDs checked in once per graph invocation. */
export type JsWorkspaceLayer = {
  readonly tsrsDirId: string;
  readonly oxlintDirId: string;
  readonly oxlintCliRelPath: string;
  readonly oxlintConfigId: string;
  readonly oxlintPluginDirId: string;
  readonly oxlintPluginNmId: string | undefined;
  readonly bunId: string;
  readonly nodeId: string;
  readonly nodeModulesId: string;
  readonly rootTsconfigId: string;
  readonly rootPackageJsonId: string;
  readonly effectBunDirId: string;
  readonly effectBunNmId: string | undefined;
};

const packagePrefixSegments = 2;

const checkinIfExists = Effect.fn("tangram.checkinIfExists")(function* (
  client: TangramClient,
  absPath: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const exists = yield* fs.exists(absPath);
  return exists ? yield* checkinOverSocket(client, absPath) : undefined;
});

const resolveTsrsDirId = Effect.fn("tangram.resolveTsrsDirId")(function* (client: TangramClient) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const tsrsRoot = (yield* Subprocess.output(["mise", "where", "npm:tsrs"])).trim();
  const tsrsPkgDir = yield* fs.realPath(path.join(tsrsRoot, "node_modules", "tsrs"));
  const platformDir = yield* fs.realPath(
    path.join(path.dirname(tsrsPkgDir), "@tsrs", `${process.platform}-${process.arch}`),
  );
  return yield* checkinOverSocket(client, platformDir);
});

const checkinRootFiles = Effect.fn("tangram.checkinRootFiles")(function* (client: TangramClient) {
  const path = yield* Path.Path;
  return yield* Effect.all({
    nodeModulesId: checkinOverSocket(client, path.join(client.repoRoot, "node_modules")),
    rootTsconfigId: checkinOverSocket(client, path.join(client.repoRoot, "tsconfig.json")),
    rootPackageJsonId: checkinOverSocket(client, path.join(client.repoRoot, "package.json")),
    oxlintConfigId: checkinOverSocket(client, path.join(client.repoRoot, ".oxlintrc.json")),
  });
});

const checkinWorkspaceDep = Effect.fn("tangram.checkinWorkspaceDep")(function* (
  client: TangramClient,
  pkgName: string,
) {
  const path = yield* Path.Path;
  const pkgDir = path.join(client.repoRoot, "packages", pkgName);
  return {
    dirId: yield* checkinOverSocket(client, pkgDir),
    nmId: yield* checkinIfExists(client, path.join(pkgDir, "node_modules")),
  };
});

/** Check in the immutable JS/TS workspace dependency layer once via `TangramNative`. */
export const resolveJsWorkspaceLayer = Effect.fn("tangram.resolveJsWorkspaceLayer")(function* (
  client: TangramClient,
) {
  const tsrsDirId = yield* resolveTsrsDirId(client);
  const { dir: oxlintDir, dirId: oxlintDirId } = yield* checkinMiseDir(client, "npm:oxlint");
  const oxlintCliRelPath = yield* resolveMiseCliRelPath(oxlintDir, "oxlint/bin/oxlint");
  const [bunId, nodeId, rootFiles, effectBun, oxlintPlugin] = yield* Effect.all([
    checkinMiseBinary(client, "bun"),
    checkinMiseBinary(client, "node"),
    checkinRootFiles(client),
    checkinWorkspaceDep(client, "effect-bun"),
    checkinWorkspaceDep(client, "oxlint-plugin-universe"),
  ]);
  return {
    tsrsDirId,
    oxlintDirId,
    oxlintCliRelPath,
    bunId,
    nodeId,
    ...rootFiles,
    effectBunDirId: effectBun.dirId,
    effectBunNmId: effectBun.nmId,
    oxlintPluginDirId: oxlintPlugin.dirId,
    oxlintPluginNmId: oxlintPlugin.nmId,
  } satisfies JsWorkspaceLayer;
});

type WorkspaceDepEntry = {
  readonly name: string;
  readonly dirId: string;
  readonly nmId: string | undefined;
};

const checkinPackageWithNm = Effect.fn("tangram.checkinPackageWithNm")(function* (
  client: TangramClient,
  pkgName: string,
) {
  const path = yield* Path.Path;
  const pkgAbs = path.join(client.repoRoot, "packages", pkgName);
  const pkgDirId = yield* checkinOverSocket(client, pkgAbs);
  const pkgNmId = yield* checkinIfExists(client, path.join(pkgAbs, "node_modules"));
  return { pkgAbs, pkgDirId, pkgNmId };
});

const workspaceDepsFields = (
  deps: readonly WorkspaceDepEntry[],
): Record<string, TangramArgValue | undefined> => {
  if (deps.length === 0) {
    return {};
  }
  const workspaceDeps = Object.fromEntries(deps.map((dep) => [dep.name, tgRef(dep.dirId)]));
  const nmEntries = deps.flatMap((dep) =>
    dep.nmId === undefined ? [] : ([[dep.name, tgRef(dep.nmId)]] as const),
  );
  return {
    workspaceDeps,
    workspaceDepNodeModules: nmEntries.length === 0 ? undefined : Object.fromEntries(nmEntries),
  };
};

const effectBunDepFor = (layer: JsWorkspaceLayer, pkgName: string): readonly WorkspaceDepEntry[] =>
  effectBunConsumers.has(pkgName)
    ? [{ name: "effect-bun", dirId: layer.effectBunDirId, nmId: layer.effectBunNmId }]
    : [];

const checkinGitignoredNodeAddons = Effect.fn("tangram.checkinGitignoredNodeAddons")(function* (
  client: TangramClient,
  pkgAbs: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const srcDir = path.join(pkgAbs, "src");
  if (!(yield* fs.exists(srcDir))) {
    return Option.none<Record<string, TangramArgValue>>();
  }
  const names = (yield* fs.readDirectory(srcDir)).filter((name) => name.endsWith(".node"));
  if (names.length === 0) {
    return Option.none<Record<string, TangramArgValue>>();
  }
  const pairs = yield* Effect.forEach(names, (name) =>
    checkinOverSocket(client, path.join(srcDir, name)).pipe(
      Effect.map((id) => [`src/${name}`, tgRef(id)] as const),
    ),
  );
  return Option.some(Object.fromEntries(pairs));
});

const optRef = (id: string | undefined): TangramArgValue | undefined =>
  id === undefined ? undefined : tgRef(id);

const runSandboxedTarget = Effect.fn("tangram.runSandboxedTarget")(function* (
  client: TangramClient,
  target: string,
  payload: Readonly<Record<string, TangramArgValue | undefined>>,
) {
  yield* buildTargetCli(client, target, ["-A", encodeTangramValue(payload)]);
  return 1;
});

const packagePayload = (
  layer: JsWorkspaceLayer,
  pkgName: string,
  pkg: { readonly pkgDirId: string; readonly pkgNmId: string | undefined },
): Record<string, TangramArgValue | undefined> => ({
  nodeModules: tgRef(layer.nodeModulesId),
  rootPackageJson: tgRef(layer.rootPackageJsonId),
  packageName: pkgName,
  packageDir: tgRef(pkg.pkgDirId),
  packageNodeModules: optRef(pkg.pkgNmId),
});

/** Run a single TypeScript package type-check inside Tangram's sandbox. */
export const runTsPackageSandboxed = Effect.fn("tangram.runTsPackageSandboxed")(function* (
  client: TangramClient,
  layer: JsWorkspaceLayer,
  tsconfigRel: string,
) {
  const pkgName = tsconfigRel.split("/")[1] ?? "";
  const pkg = yield* checkinPackageWithNm(client, pkgName);
  return yield* runSandboxedTarget(client, "./packages/tangram#checkTsPackage", {
    tsrsDir: tgRef(layer.tsrsDirId),
    rootTsconfig: tgRef(layer.rootTsconfigId),
    ...packagePayload(layer, pkgName, pkg),
    ...workspaceDepsFields(effectBunDepFor(layer, pkgName)),
  });
});

/** Run type-aware `oxlint --max-warnings 0` for a single package inside Tangram's sandbox. */
export const runOxlintPackageSandboxed = Effect.fn("tangram.runOxlintPackageSandboxed")(function* (
  client: TangramClient,
  layer: JsWorkspaceLayer,
  pkgName: string,
) {
  const pkg = yield* checkinPackageWithNm(client, pkgName);
  const deps: WorkspaceDepEntry[] = [
    {
      name: "oxlint-plugin-universe",
      dirId: layer.oxlintPluginDirId,
      nmId: layer.oxlintPluginNmId,
    },
    ...effectBunDepFor(layer, pkgName),
  ];
  return yield* runSandboxedTarget(client, "./packages/tangram#checkOxlintPackage", {
    node: tgRef(layer.nodeId),
    oxlintDir: tgRef(layer.oxlintDirId),
    oxlintCliRelPath: layer.oxlintCliRelPath,
    tsrsDir: tgRef(layer.tsrsDirId),
    oxlintConfig: tgRef(layer.oxlintConfigId),
    rootTsconfig: tgRef(layer.rootTsconfigId),
    ...packagePayload(layer, pkgName, pkg),
    ...workspaceDepsFields(deps),
  });
});

/** Run a single Bun test file inside Tangram's sandbox against the immutable `node_modules` layer. */
export const runBunTestSandboxed = Effect.fn("tangram.runBunTestSandboxed")(function* (
  client: TangramClient,
  layer: JsWorkspaceLayer,
  testRel: string,
) {
  const parts = testRel.split("/");
  const pkgName = parts[1] ?? "";
  const testInsidePkg = parts.slice(packagePrefixSegments).join("/");
  const pkg = yield* checkinPackageWithNm(client, pkgName);
  const extraPackageFiles = Option.getOrUndefined(
    yield* checkinGitignoredNodeAddons(client, pkg.pkgAbs),
  );
  return yield* runSandboxedTarget(client, "./packages/tangram#runBunTest", {
    bun: tgRef(layer.bunId),
    ...packagePayload(layer, pkgName, pkg),
    ...workspaceDepsFields(effectBunDepFor(layer, pkgName)),
    extraPackageFiles,
    testRelPath: testInsidePkg,
  });
});

/** Run a single Node test file inside Tangram's sandbox against the immutable `node_modules` layer. */
export const runNodeTestSandboxed = Effect.fn("tangram.runNodeTestSandboxed")(function* (
  client: TangramClient,
  layer: JsWorkspaceLayer,
  testRel: string,
) {
  const parts = testRel.split("/");
  const pkgName = parts[1] ?? "";
  const testInsidePkg = parts.slice(packagePrefixSegments).join("/");
  const pkg = yield* checkinPackageWithNm(client, pkgName);
  return yield* runSandboxedTarget(client, "./packages/tangram#runNodeTest", {
    node: tgRef(layer.nodeId),
    ...packagePayload(layer, pkgName, pkg),
    testRelPath: testInsidePkg,
  });
});
