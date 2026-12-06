/**
 * Tangram-sandboxed file & LuaUnit suite executors invoked by `tg-graph.ts`.
 */
import * as Subprocess from "@universe/effect-bun/Subprocess";
import { Effect, FileSystem, Path } from "effect";
import { buildTargetCli, checkinMiseBinary, checkinOverSocket } from "#client";
import { encodeTangramValue, tgRef } from "#tangram-arg";
import type { TangramArgValue } from "#tangram-arg";
import type { TangramClient } from "#client";

/** Specification for a single-file Tangram-sandboxed check suite. */
export type FileSuiteSpec = {
  readonly name: string;
  readonly tool: string;
  readonly match: (relPath: string) => boolean;
  readonly argsBefore: readonly string[];
  readonly argsAfter: readonly string[];
  readonly configRel?: string;
  readonly configName?: string;
  readonly configFlag?: string;
};

const packagePrefixSegments = 2;

const tomlSuiteSpec: FileSuiteSpec = {
  name: "toml",
  tool: "tombi",
  match: (rel) => rel.endsWith(".toml") && rel !== "Cargo.toml" && !rel.endsWith("/Cargo.toml"),
  argsBefore: ["lint", "--offline", "--quiet"],
  argsAfter: [],
  configRel: ".config/tombi.toml",
  configName: "tombi.toml",
};

/** Registry of per-file Tangram-sandboxed check suites. */
export const fileSuiteSpecs = new Map<string, FileSuiteSpec>([
  ["toml", tomlSuiteSpec],
  [
    "lua",
    {
      name: "lua",
      tool: "stylua",
      match: (rel) => rel.endsWith(".lua"),
      argsBefore: ["--check"],
      argsAfter: [],
      configRel: ".config/stylua.toml",
      configName: "stylua.toml",
      configFlag: "--config-path",
    },
  ],
  [
    "shell",
    {
      name: "shell",
      tool: "shfmt",
      match: (rel) => rel.endsWith(".sh") || rel.endsWith(".zsh"),
      argsBefore: ["-d"],
      argsAfter: [],
      configRel: ".editorconfig",
      configName: ".editorconfig",
    },
  ],
  [
    "pkl",
    {
      name: "pkl",
      tool: "pkl",
      match: (rel) => rel.endsWith(".pkl"),
      argsBefore: ["eval"],
      argsAfter: [],
    },
  ],
]);

const buildConfigArgFields = Effect.fn("tangram.buildConfigArgFields")(function* (
  client: TangramClient,
  spec: FileSuiteSpec,
) {
  const path = yield* Path.Path;
  if (spec.configRel === undefined || spec.configName === undefined) {
    return {};
  }
  const cfgId = yield* checkinOverSocket(client, path.join(client.repoRoot, spec.configRel));
  return {
    configFile: tgRef(cfgId),
    configName: spec.configName,
    configFlag: spec.configFlag,
  } satisfies Record<string, TangramArgValue | undefined>;
});

const checkinMatchedFiles = Effect.fn("tangram.checkinMatchedFiles")(function* (
  client: TangramClient,
  matched: readonly string[],
) {
  const path = yield* Path.Path;
  return yield* Effect.forEach(
    matched,
    (rel) =>
      checkinOverSocket(client, path.join(client.repoRoot, rel)).pipe(
        Effect.map((id) => [rel, tgRef(id)] as const),
      ),
    { concurrency: 16 },
  );
});

/**
 * Run a per-file Tangram-sandboxed suite via `./packages/tangram#checkFiles`.
 */
export const runFileSuite = Effect.fn("tangram.runFileSuite")(function* (
  client: TangramClient,
  spec: FileSuiteSpec,
  allFiles: readonly string[],
) {
  const matched = allFiles.filter((rel) => spec.match(rel));
  if (matched.length === 0) {
    return 0;
  }
  const toolId = yield* checkinMiseBinary(client, spec.tool);
  const pairs = yield* checkinMatchedFiles(client, matched);
  const configFields = yield* buildConfigArgFields(client, spec);
  const arg = encodeTangramValue({
    tool: tgRef(toolId),
    toolName: spec.tool,
    files: Object.fromEntries(pairs),
    argsBefore: spec.argsBefore,
    argsAfter: spec.argsAfter,
    ...configFields,
  });
  yield* buildTargetCli(client, "./packages/tangram#checkFiles", ["-A", arg]);
  return matched.length;
});

/**
 * Run standalone `.toml` files in Tangram's sandbox plus workspace-aware
 * `Cargo.toml` manifests on the host.
 */
export const runTomlNode = Effect.fn("tangram.runTomlNode")(function* (
  client: TangramClient,
  allFiles: readonly string[],
) {
  const standaloneCount = yield* runFileSuite(client, tomlSuiteSpec, allFiles);
  const cargoTomls = allFiles.filter((rel) => rel === "Cargo.toml" || rel.endsWith("/Cargo.toml"));
  if (cargoTomls.length > 0) {
    yield* Subprocess.run(["tombi", "lint", "--offline", "--quiet", ...cargoTomls], {
      cwd: client.repoRoot,
    });
  }
  return standaloneCount + cargoTomls.length;
});

const resolveLuaRuntime = Effect.fn("tangram.resolveLuaRuntime")(function* (client: TangramClient) {
  const path = yield* Path.Path;
  const luajitId = yield* checkinMiseBinary(client, "luajit");
  const luaunitDir = (yield* Subprocess.output(["mise", "where", "http:luaunit"])).trim();
  const luaunitId = yield* checkinOverSocket(client, path.join(luaunitDir, "luaunit.lua"));
  return { luajitId, luaunitId };
});

/**
 * Run a single LuaUnit test file inside Tangram's sandbox via
 * `./packages/tangram#runLuaUnitTest`.
 */
export const runLuaTestNode = Effect.fn("tangram.runLuaTestNode")(function* (
  client: TangramClient,
  testRel: string,
) {
  const path = yield* Path.Path;
  const { luajitId, luaunitId } = yield* resolveLuaRuntime(client);
  const parts = testRel.split("/");
  const pkgRel = `${parts[0]}/${parts[1]}`;
  const testInsidePkg = parts.slice(packagePrefixSegments).join("/");
  const pkgDirId = yield* checkinOverSocket(client, path.join(client.repoRoot, pkgRel));
  const arg = encodeTangramValue({
    luajit: tgRef(luajitId),
    luaunit: tgRef(luaunitId),
    packageDir: tgRef(pkgDirId),
    testRelPath: testInsidePkg,
  });
  yield* buildTargetCli(client, "./packages/tangram#runLuaUnitTest", ["-A", arg]);
  return 1;
});

/** Check in a mise tool directory (`mise where <spec>`) and return its local path + artifact ID. */
export const checkinMiseDir = Effect.fn("tangram.checkinMiseDir")(function* (
  client: TangramClient,
  spec: string,
) {
  const dir = (yield* Subprocess.output(["mise", "where", spec])).trim();
  const dirId = yield* checkinOverSocket(client, dir);
  return { dir, dirId };
});

/** Resolve an npm CLI entrypoint relative to its mise tool directory via `realPath`. */
export const resolveMiseCliRelPath = Effect.fn("tangram.resolveMiseCliRelPath")(function* (
  toolDir: string,
  nodeModulesRelPath: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const realCli = yield* fs.realPath(path.join(toolDir, "node_modules", nodeModulesRelPath));
  return path.relative(toolDir, realCli);
});

/** Type-check or model-check a single `.qnt` specification inside Tangram's sandbox. */
export const runQuintSandboxed = Effect.fn("tangram.runQuintSandboxed")(function* (
  client: TangramClient,
  qntRel: string,
  mode: "typecheck" | "run",
) {
  const path = yield* Path.Path;
  const nodeId = yield* checkinMiseBinary(client, "node");
  const { dir: quintDir, dirId: quintDirId } = yield* checkinMiseDir(
    client,
    "npm:@informalsystems/quint",
  );
  const cliRelPath = yield* resolveMiseCliRelPath(
    quintDir,
    "@informalsystems/quint/dist/src/cli.js",
  );
  const fileId = yield* checkinOverSocket(client, path.join(client.repoRoot, qntRel));
  const arg = encodeTangramValue({
    node: tgRef(nodeId),
    quintDir: tgRef(quintDirId),
    cliRelPath,
    file: tgRef(fileId),
    filename: path.basename(qntRel),
    mode,
  });
  yield* buildTargetCli(client, "./packages/tangram#checkQuintFile", ["-A", arg]);
  return 1;
});

/** Extract and render each Mermaid diagram block from a Markdown file inside Tangram's sandbox. */
export const runMermaidSandboxed = Effect.fn("tangram.runMermaidSandboxed")(function* (
  client: TangramClient,
  mdRel: string,
) {
  const path = yield* Path.Path;
  const nodeId = yield* checkinMiseBinary(client, "node");
  const { dir: mmdcDir, dirId: mmdcDirId } = yield* checkinMiseDir(
    client,
    "npm:@mermaid-js/mermaid-cli",
  );
  const cliRelPath = yield* resolveMiseCliRelPath(mmdcDir, "@mermaid-js/mermaid-cli/src/cli.js");
  const mdId = yield* checkinOverSocket(client, path.join(client.repoRoot, mdRel));
  const arg = encodeTangramValue({
    node: tgRef(nodeId),
    mmdcDir: tgRef(mmdcDirId),
    cliRelPath,
    markdown: tgRef(mdId),
  });
  yield* buildTargetCli(client, "./packages/tangram#checkMermaidMarkdown", ["-A", arg]);
  return 1;
});
