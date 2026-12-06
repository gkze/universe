#!/usr/bin/env bun
/**
 * Run universe's fine-grained Tangram + Effect build & check graph against the
 * persistent XDG Tangram content-addressed store.
 *
 * - Talks directly to `$TANGRAM_DIRECTORY/socket` via `#client` (`napi-rs`
 *   wrapper around upstream `tangram_client`).
 * - Schedules nodes in topological dependency waves via `#dag`, capturing
 *   cross-language and intra-workspace edges (`rust:oxlint-effect -> ts:oxlint-effect`,
 *   `rust:tangram-effect -> ts:tangram`, `ts:effect-bun ->` its consumer packages).
 *
 * Usage: tg-graph.ts [--suite fast|toml|lua|shell|pkl|lua-test|ts|oxlint|bun-test|node-test|quint|mermaid|rust|swift|all]
 */
import * as Script from "@universe/effect-bun/Script";
import * as Subprocess from "@universe/effect-bun/Subprocess";
import { Command, Flag } from "effect/cli";
import { Console, Data, Effect, Path } from "effect";
import { TangramNativeLive, ensurePersistentServer } from "#client";
import { buildUniverseDag, rustCrateSpecs, subgraphForSuites, topoWaves } from "#dag";
import {
  fileSuiteSpecs,
  runFileSuite,
  runLuaTestNode,
  runMermaidSandboxed,
  runQuintSandboxed,
  runTomlNode,
} from "#suites";
import {
  resolveJsWorkspaceLayer,
  runBunTestSandboxed,
  runNodeTestSandboxed,
  runOxlintPackageSandboxed,
  runTsPackageSandboxed,
} from "#ecosystem-runners";
import type { GraphNode } from "#dag";
import type { JsWorkspaceLayer } from "#ecosystem-runners";
import type { TangramClient } from "#client";
import { collectRepoFiles } from "#repo-files";

/** Raised when an unknown suite name is requested. */
export class GraphError extends Data.TaggedError("GraphError")<{
  readonly message: string;
}> {}

const fastSuites = ["toml", "lua", "shell", "pkl", "ts", "oxlint"] as const;
const slowSuites = [
  "lua-test",
  "quint",
  "mermaid",
  "bun-test",
  "node-test",
  "rust",
  "swift",
] as const;
const allSuiteNames: readonly string[] = [...fastSuites, ...slowSuites];
const allSuiteSet = new Set(allSuiteNames);

/**
 * Resolve the list of suite names implied by a `--suite` selector.
 * @param selector - CLI `--suite` value (`fast`, `all`, or a single suite name).
 * @returns Ordered list of suite names to run, or an error if unknown.
 */
export const resolveSuites = (selector: string): Effect.Effect<readonly string[], GraphError> => {
  switch (selector) {
    case "fast": {
      return Effect.succeed(fastSuites);
    }
    case "all": {
      return Effect.succeed(allSuiteNames);
    }
    default: {
      return allSuiteSet.has(selector)
        ? Effect.succeed([selector])
        : Effect.fail(new GraphError({ message: `unknown suite: ${selector}` }));
    }
  }
};

const runRustCrateNode = Effect.fn("tangram.runRustCrateNode")(function* (
  repoRoot: string,
  crateName: string,
) {
  const spec = rustCrateSpecs.find((crate) => crate.name === crateName);
  const extraArgs = spec?.extraArgs ?? [];
  const env = { CARGO_INCREMENTAL: "0" };
  yield* Subprocess.run(
    [
      "cargo",
      "clippy",
      "-p",
      crateName,
      "--locked",
      "--all-targets",
      ...extraArgs,
      "--",
      "-D",
      "warnings",
    ],
    { cwd: repoRoot, env },
  );
  yield* Subprocess.run(["cargo", "test", "-p", crateName, "--locked", ...extraArgs], {
    cwd: repoRoot,
    env,
  });
  return 1;
});

const runSwiftNode = Effect.fn("tangram.runSwiftNode")(function* (
  repoRoot: string,
  pkgPath: string,
) {
  if (process.platform !== "darwin") {
    return 0;
  }
  yield* Subprocess.run(["swift", "test", "--package-path", pkgPath], { cwd: repoRoot });
  return 1;
});

const runTangramFileNode = (client: TangramClient, target: string, allFiles: readonly string[]) => {
  if (target === "toml") {
    return runTomlNode(client, allFiles);
  }
  const spec = fileSuiteSpecs.get(target);
  return spec === undefined
    ? Effect.fail(new GraphError({ message: `unknown file suite: ${target}` }))
    : runFileSuite(client, spec, allFiles);
};

const runSimpleSubprocess = (repoRoot: string, argv: readonly [string, ...string[]]) =>
  Subprocess.run(argv, { cwd: repoRoot }).pipe(Effect.as(1));

type RunContext = {
  readonly client: TangramClient;
  readonly allFiles: readonly string[];
  readonly jsLayer: JsWorkspaceLayer | undefined;
};

const runQuintBoth = Effect.fn("tangram.runQuintBoth")(function* (
  client: TangramClient,
  target: string,
) {
  yield* runQuintSandboxed(client, target, "typecheck");
  return yield* runQuintSandboxed(client, target, "run");
});

const runTsNode = (ctx: RunContext, target: string) =>
  ctx.jsLayer === undefined
    ? runSimpleSubprocess(ctx.client.repoRoot, ["tsrs", "-p", target, "--noEmit", "--fast"])
    : runTsPackageSandboxed(ctx.client, ctx.jsLayer, target);

const runOxlintNode = (ctx: RunContext, target: string) =>
  ctx.jsLayer === undefined
    ? runSimpleSubprocess(ctx.client.repoRoot, [
        "oxlint",
        "--max-warnings",
        "0",
        `packages/${target}`,
      ])
    : runOxlintPackageSandboxed(ctx.client, ctx.jsLayer, target);

// Tests that require host-only binaries blocked by macOS Seatbelt (`mise`,
// `/bin/echo`, `/usr/bin/true`, `tar`/`zip`/`unzip`) stay on the host instead
// of smuggling host toolchains into Tangram's sandbox.
const hostOnlyBunTests = new Set([
  "packages/catppuccin/scripts/catppuccin-flavor.test.ts",
  "packages/effect-bun/src/JsonSchema.test.ts",
  "packages/effect-bun/src/Subprocess.test.ts",
  "packages/tangram/scripts/build-runtime.test.ts",
  "packages/tangram/src/surface.test.ts",
]);
const hostOnlyNodeTests = new Set([
  "packages/skills/scripts/org-dir-archive.test.ts",
  "packages/skills/scripts/org-dir.test.ts",
]);

const runBunTestEntry = (ctx: RunContext, target: string) =>
  ctx.jsLayer === undefined || hostOnlyBunTests.has(target)
    ? runSimpleSubprocess(ctx.client.repoRoot, ["bun", "test", target])
    : runBunTestSandboxed(ctx.client, ctx.jsLayer, target);

const runNodeTestEntry = (ctx: RunContext, target: string) =>
  ctx.jsLayer === undefined || hostOnlyNodeTests.has(target)
    ? runSimpleSubprocess(ctx.client.repoRoot, ["node", "--test", target])
    : runNodeTestSandboxed(ctx.client, ctx.jsLayer, target);

const nodeRunners = {
  "tangram-file": (ctx: RunContext, target: string) =>
    runTangramFileNode(ctx.client, target, ctx.allFiles),
  "tangram-test": (ctx: RunContext, target: string) => runLuaTestNode(ctx.client, target),
  "ts-package": runTsNode,
  "oxlint-package": runOxlintNode,
  "bun-test": runBunTestEntry,
  "node-test": runNodeTestEntry,
  quint: (ctx: RunContext, target: string) => runQuintBoth(ctx.client, target),
  mermaid: (ctx: RunContext, target: string) => runMermaidSandboxed(ctx.client, target),
  "rust-crate": (ctx: RunContext, target: string) => runRustCrateNode(ctx.client.repoRoot, target),
  "swift-package": (ctx: RunContext, target: string) => runSwiftNode(ctx.client.repoRoot, target),
};

const runNode = Effect.fn("tangram.runNode")(function* (ctx: RunContext, node: GraphNode) {
  return yield* nodeRunners[node.kind](ctx, node.target);
});

const runWave = Effect.fn("tangram.runWave")(function* (
  ctx: RunContext,
  wave: readonly GraphNode[],
) {
  // Cargo locks `target/` across concurrent invocations, so run rust crates
  // serially while every other node in the wave fans out in parallel.
  const rustNodes = wave.filter((node) => node.kind === "rust-crate");
  const parallelNodes = wave.filter((node) => node.kind !== "rust-crate");
  const parallelCounts = yield* Effect.forEach(
    parallelNodes,
    (node) => runNode(ctx, node).pipe(Effect.map((count) => [node.suite, count] as const)),
    { concurrency: "unbounded" },
  );
  const rustCounts = yield* Effect.forEach(rustNodes, (node) =>
    runNode(ctx, node).pipe(Effect.map((count) => [node.suite, count] as const)),
  );
  return [...parallelCounts, ...rustCounts];
});

const executeWaves = Effect.fn("tangram.executeWaves")(function* (
  ctx: RunContext,
  waves: readonly (readonly GraphNode[])[],
) {
  const totals = new Map<string, number>();
  for (const wave of waves) {
    const counts = yield* runWave(ctx, wave);
    for (const [name, count] of counts) {
      totals.set(name, (totals.get(name) ?? 0) + count);
    }
  }
  return totals;
});

const suiteFlag = Flag.String("suite").pipe(
  Flag.withAlias("s"),
  Flag.withDefault("fast"),
  Flag.withDescription(
    "Suite to run: fast, toml, lua, shell, pkl, lua-test, quint, mermaid, ts, oxlint, bun-test, node-test, rust, swift, or all",
  ),
);

const jsLayerSuites = new Set(["ts", "oxlint", "bun-test", "node-test"]);

const prepareRunContext = Effect.fn("tangram.prepareRunContext")(function* (
  repoRoot: string,
  suites: readonly string[],
) {
  const allFiles = yield* collectRepoFiles(repoRoot);
  const waves = yield* topoWaves(subgraphForSuites(buildUniverseDag(allFiles), new Set(suites)));
  const client = yield* ensurePersistentServer(repoRoot);
  const needsJsLayer = suites.some((name) => jsLayerSuites.has(name));
  const jsLayer = needsJsLayer ? yield* resolveJsWorkspaceLayer(client) : undefined;
  return { ctx: { client, allFiles, jsLayer } satisfies RunContext, waves };
});

const command = Command.make("tg-graph", { suite: suiteFlag }, ({ suite }) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const repoRoot = path.resolve(import.meta.dir, "..", "..", "..");
    const started = Date.now();
    const suites = yield* resolveSuites(suite);
    const { ctx, waves } = yield* prepareRunContext(repoRoot, suites);
    const totals = yield* executeWaves(ctx, waves);
    const summary = suites.map((name) => `${name}=${totals.get(name) ?? 0}`).join(", ");
    yield* Console.log(
      `tangram graph [${suite}] passed in ${Date.now() - started}ms across ${waves.length} wave(s) (${summary})`,
    );
  }).pipe(Effect.provide(TangramNativeLive)),
).pipe(Command.withDescription("Run fine-grained Tangram + Effect build & check graph"));

Script.main(import.meta, command);
