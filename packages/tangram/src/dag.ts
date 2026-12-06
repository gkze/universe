/**
 * Typed Effect `Schema` build-graph DAG and topological wave scheduler for
 * `universe`.
 *
 * Captures explicit cross-language and intra-workspace edges (such as
 * `rust:oxlint-effect -> ts:oxlint-effect -> bun-test:oxlint-effect` and
 * `ts:effect-bun ->` its consumer packages) so suites execute in dependency
 * waves with maximum safe concurrency.
 */
import { Data, Effect, Schema } from "effect";

const NodeKindSchema = Schema.Literals([
  "tangram-file",
  "tangram-test",
  "ts-package",
  "oxlint-package",
  "bun-test",
  "node-test",
  "quint",
  "mermaid",
  "rust-crate",
  "swift-package",
]);

const GraphNodeSchema = Schema.Struct({
  id: Schema.String,
  suite: Schema.String,
  kind: NodeKindSchema,
  target: Schema.String,
  dependsOn: Schema.Array(Schema.String),
});

/** Decoded build-graph node. */
export type GraphNode = Schema.Schema.Type<typeof GraphNodeSchema>;

/** Raised when the build-graph DAG contains a dependency cycle or dangling edge. */
export class DagError extends Data.TaggedError("DagError")<{
  readonly reason: "cycle" | "missing-dependency" | "duplicate-id";
  readonly nodeIds: readonly string[];
}> {}

/** Workspace packages that depend on `@universe/effect-bun`. */
export const effectBunConsumers: ReadonlySet<string> = new Set([
  "build-volume",
  "catppuccin",
  "macos-desktop",
  "meerkat",
  "rex",
  "shell",
  "tangram",
  "xcode",
  "xdg",
]);

/** Canonical Cargo workspace crates in `universe`. */
export const rustCrateSpecs: readonly {
  readonly name: string;
  readonly extraArgs: readonly string[];
}[] = [
  { name: "oxlint-effect", extraArgs: [] },
  { name: "sequoia-secure-enclave", extraArgs: ["--features", "tool,crypto-openssl"] },
  { name: "tangram-effect", extraArgs: [] },
  { name: "zed-efm", extraArgs: [] },
  { name: "zed-tangram", extraArgs: [] },
];

const swiftPackagePaths: readonly string[] = ["packages/macos-tcc"];

const minPackagePathSegments = 2;

const rustDepsByPackage = new Map<string, readonly string[]>([
  ["oxlint-effect", ["rust:oxlint-effect"]],
  ["tangram", ["rust:tangram-effect"]],
]);

const rustDepForPackage = (pkg: string): readonly string[] => rustDepsByPackage.get(pkg) ?? [];

const tsPackageNode = (pkg: string): GraphNode => ({
  id: `ts:${pkg}`,
  suite: "ts",
  kind: "ts-package",
  target: `packages/${pkg}/tsconfig.json`,
  dependsOn: [...(effectBunConsumers.has(pkg) ? ["ts:effect-bun"] : []), ...rustDepForPackage(pkg)],
});

const packageFromRelPath = (relPath: string): string | undefined => {
  const parts = relPath.split("/");
  return parts[0] === "packages" && parts.length >= minPackagePathSegments ? parts[1] : undefined;
};

const oxlintPackageNode = (pkg: string): GraphNode => ({
  id: `oxlint:${pkg}`,
  suite: "oxlint",
  kind: "oxlint-package",
  target: pkg,
  dependsOn: rustDepForPackage(pkg),
});

const isNodeTestPath = (rel: string): boolean =>
  rel.endsWith(".test.ts") &&
  (rel.startsWith("packages/oxlint-plugin-universe/") || rel.startsWith("packages/skills/"));

const buildTestNodes = (
  files: readonly string[],
  knownTsIds: ReadonlySet<string>,
  kind: "bun-test" | "node-test",
): readonly GraphNode[] =>
  files.map((rel) => {
    const pkg = packageFromRelPath(rel);
    const tsDep = pkg === undefined ? undefined : `ts:${pkg}`;
    return {
      id: `${kind}:${rel}`,
      suite: kind,
      kind,
      target: rel,
      dependsOn: tsDep !== undefined && knownTsIds.has(tsDep) ? [tsDep] : [],
    };
  });

const buildBunTestNodes = (
  allFiles: readonly string[],
  knownTsIds: ReadonlySet<string>,
): readonly GraphNode[] =>
  buildTestNodes(
    allFiles.filter((rel) => rel.endsWith(".test.ts") && !isNodeTestPath(rel)),
    knownTsIds,
    "bun-test",
  );

const buildNodeTestNodes = (
  allFiles: readonly string[],
  knownTsIds: ReadonlySet<string>,
): readonly GraphNode[] =>
  buildTestNodes(
    allFiles.filter((rel) => isNodeTestPath(rel)),
    knownTsIds,
    "node-test",
  );

const buildLuaTestNodes = (allFiles: readonly string[]): readonly GraphNode[] =>
  allFiles
    .filter(
      (rel) =>
        rel.startsWith("packages/") &&
        rel.includes("/tests/") &&
        rel.endsWith("_test.lua") &&
        !rel.endsWith("_nvim_test.lua"),
    )
    .map((rel) => ({
      id: `lua-test:${rel}`,
      suite: "lua-test",
      kind: "tangram-test",
      target: rel,
      dependsOn: ["file:lua"],
    }));

const buildFileKindNodes = (
  allFiles: readonly string[],
  ext: string,
  suite: "quint" | "mermaid",
): readonly GraphNode[] =>
  allFiles
    .filter((rel) => rel.endsWith(ext))
    .map((rel) => ({ id: `${suite}:${rel}`, suite, kind: suite, target: rel, dependsOn: [] }));

const fileSuites: readonly GraphNode[] = [
  { id: "file:toml", suite: "toml", kind: "tangram-file", target: "toml", dependsOn: [] },
  { id: "file:lua", suite: "lua", kind: "tangram-file", target: "lua", dependsOn: [] },
  { id: "file:shell", suite: "shell", kind: "tangram-file", target: "shell", dependsOn: [] },
  { id: "file:pkl", suite: "pkl", kind: "tangram-file", target: "pkl", dependsOn: [] },
];

/**
 * Construct universe's full typed build & check DAG.
 * @param allFiles - Tracked/non-ignored repo-relative file paths.
 * @returns Ordered list of `GraphNode`s with explicit cross-language edges.
 */
export const buildUniverseDag = (allFiles: readonly string[]): readonly GraphNode[] => {
  const rustNodes: readonly GraphNode[] = rustCrateSpecs.map((crate) => ({
    id: `rust:${crate.name}`,
    suite: "rust",
    kind: "rust-crate",
    target: crate.name,
    dependsOn: [],
  }));
  const swiftNodes: readonly GraphNode[] = swiftPackagePaths.map((pkg) => ({
    id: `swift:${pkg}`,
    suite: "swift",
    kind: "swift-package",
    target: pkg,
    dependsOn: [],
  }));
  const tsPackages = allFiles
    .filter((rel) => rel.startsWith("packages/") && rel.endsWith("/tsconfig.json"))
    .map((rel) => rel.split("/")[1])
    .filter((pkg): pkg is string => pkg !== undefined)
    .toSorted();
  const tsNodes = tsPackages.map((pkg) => tsPackageNode(pkg));
  const oxlintNodes = tsPackages.map((pkg) => oxlintPackageNode(pkg));
  const knownTsIds = new Set(tsNodes.map((node) => node.id));
  return [
    ...fileSuites,
    ...rustNodes,
    ...swiftNodes,
    ...tsNodes,
    ...oxlintNodes,
    ...buildLuaTestNodes(allFiles),
    ...buildFileKindNodes(allFiles, ".qnt", "quint"),
    ...buildFileKindNodes(allFiles, ".md", "mermaid"),
    ...buildBunTestNodes(allFiles, knownTsIds),
    ...buildNodeTestNodes(allFiles, knownTsIds),
  ];
};

/**
 * Project a DAG to only `selectedSuites`, pruning external edges.
 * @param nodes - Full build-graph DAG.
 * @param selectedSuites - Suite names requested by the caller.
 * @returns Self-contained subgraph ready for topological wave scheduling.
 */
export const subgraphForSuites = (
  nodes: readonly GraphNode[],
  selectedSuites: ReadonlySet<string>,
): readonly GraphNode[] => {
  const kept = nodes.filter((node) => selectedSuites.has(node.suite));
  const keptIds = new Set(kept.map((node) => node.id));
  return kept.map((node) => ({
    id: node.id,
    suite: node.suite,
    kind: node.kind,
    target: node.target,
    dependsOn: node.dependsOn.filter((dep) => keptIds.has(dep)),
  }));
};

const validateDag = (
  nodes: readonly GraphNode[],
): Effect.Effect<Map<string, GraphNode>, DagError> => {
  const byId = new Map<string, GraphNode>();
  for (const node of nodes) {
    if (byId.has(node.id)) {
      return Effect.fail(new DagError({ reason: "duplicate-id", nodeIds: [node.id] }));
    }
    byId.set(node.id, node);
  }
  const missing = nodes.flatMap((node) => node.dependsOn.filter((dep) => !byId.has(dep)));
  if (missing.length > 0) {
    return Effect.fail(new DagError({ reason: "missing-dependency", nodeIds: missing }));
  }
  return Effect.succeed(byId);
};

const pruneResolved = (
  remaining: Map<string, Set<string>>,
  resolvedIds: readonly string[],
): void => {
  for (const id of resolvedIds) {
    remaining.delete(id);
  }
  for (const deps of remaining.values()) {
    for (const id of resolvedIds) {
      deps.delete(id);
    }
  }
};

const nextWaveIds = (remaining: ReadonlyMap<string, ReadonlySet<string>>): readonly string[] =>
  [...remaining.entries()]
    .filter(([, deps]) => deps.size === 0)
    .map(([id]) => id)
    .toSorted();

/**
 * Partition a validated DAG into parallel topological execution waves using
 * Kahn's algorithm, failing with `DagError` on duplicate IDs, missing edges,
 * or dependency cycles.
 * @param nodes - Build-graph nodes to schedule.
 * @returns Ordered waves where every node in a wave can execute concurrently.
 */
export const topoWaves = (
  nodes: readonly GraphNode[],
): Effect.Effect<readonly (readonly GraphNode[])[], DagError> =>
  Effect.gen(function* () {
    const byId = yield* validateDag(nodes);
    const remaining = new Map(nodes.map((node) => [node.id, new Set(node.dependsOn)]));
    const waves: (readonly GraphNode[])[] = [];
    while (remaining.size > 0) {
      const readyIds = nextWaveIds(remaining);
      if (readyIds.length === 0) {
        return yield* new DagError({ reason: "cycle", nodeIds: [...remaining.keys()].toSorted() });
      }
      waves.push(
        readyIds.map((id) => byId.get(id)).filter((node): node is GraphNode => node !== undefined),
      );
      pruneResolved(remaining, readyIds);
    }
    return waves;
  });
