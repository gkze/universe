import * as Testing from "@universe/effect-bun/Testing";
import { Effect, Exit } from "effect";
import { buildUniverseDag, subgraphForSuites, topoWaves } from "#dag";
import { describe, expect } from "bun:test";
import type { GraphNode } from "#dag";

const sampleFiles = [
  "packages/build-volume/tsconfig.json",
  "packages/effect-bun/tsconfig.json",
  "packages/tangram/tsconfig.json",
  "packages/oxlint-effect/tsconfig.json",
  "packages/oxlint-plugin-universe/tsconfig.json",
  "packages/skills/tsconfig.json",
  "packages/tangram/src/dag.test.ts",
  "packages/oxlint-effect/src/index.test.ts",
  "packages/oxlint-plugin-universe/src/rules/no-import-extension.test.ts",
  "packages/skills/scripts/ste-check-structure.test.ts",
  "packages/mise-sparkle/tests/sparkle_test.lua",
];

describe("build-graph DAG", () => {
  Testing.effect("encodes cross-language and workspace dependency edges in topological waves", () =>
    Effect.gen(function* () {
      const dag = buildUniverseDag(sampleFiles);
      const waves = yield* topoWaves(dag);
      const waveIndex = (id: string): number =>
        waves.findIndex((wave) => wave.some((node) => node.id === id));

      expect(waveIndex("rust:oxlint-effect")).toBeLessThan(waveIndex("ts:oxlint-effect"));
      expect(waveIndex("ts:oxlint-effect")).toBeLessThan(
        waveIndex("bun-test:packages/oxlint-effect/src/index.test.ts"),
      );
      expect(waveIndex("ts:effect-bun")).toBeLessThan(waveIndex("ts:build-volume"));
      expect(waveIndex("ts:effect-bun")).toBeLessThan(waveIndex("ts:tangram"));
      expect(waveIndex("ts:skills")).toBe(0);
      expect(waveIndex("ts:tangram")).toBeLessThan(
        waveIndex("bun-test:packages/tangram/src/dag.test.ts"),
      );
      expect(waveIndex("file:lua")).toBeLessThan(
        waveIndex("lua-test:packages/mise-sparkle/tests/sparkle_test.lua"),
      );
      expect(waveIndex("rust:oxlint-effect")).toBeLessThan(waveIndex("oxlint:oxlint-effect"));
      expect(waveIndex("ts:oxlint-plugin-universe")).toBeLessThan(
        waveIndex(
          "node-test:packages/oxlint-plugin-universe/src/rules/no-import-extension.test.ts",
        ),
      );
      expect(waveIndex("ts:skills")).toBeLessThan(
        waveIndex("node-test:packages/skills/scripts/ste-check-structure.test.ts"),
      );
    }),
  );

  Testing.effect("subgraphForSuites prunes edges outside the selected suites", () =>
    Effect.gen(function* () {
      const dag = buildUniverseDag(sampleFiles);
      const tsOnly = subgraphForSuites(dag, new Set(["ts"]));
      const waves = yield* topoWaves(tsOnly);
      expect(waves.length).toBe(2);
      expect(waves[0]?.some((node) => node.id === "ts:effect-bun")).toBe(true);
      expect(waves[1]?.some((node) => node.id === "ts:tangram")).toBe(true);
    }),
  );

  Testing.effect("topoWaves fails with DagError on cycles, missing deps, and duplicate IDs", () =>
    Effect.gen(function* () {
      const cyclic: readonly GraphNode[] = [
        { id: "a", suite: "s", kind: "ts-package", target: "a", dependsOn: ["b"] },
        { id: "b", suite: "s", kind: "ts-package", target: "b", dependsOn: ["a"] },
      ];
      const missing: readonly GraphNode[] = [
        { id: "a", suite: "s", kind: "ts-package", target: "a", dependsOn: ["ghost"] },
      ];
      const duplicate: readonly GraphNode[] = [
        { id: "a", suite: "s", kind: "ts-package", target: "a", dependsOn: [] },
        { id: "a", suite: "s", kind: "ts-package", target: "a", dependsOn: [] },
      ];
      const cycleExit = yield* Effect.exit(topoWaves(cyclic));
      const missingExit = yield* Effect.exit(topoWaves(missing));
      const duplicateExit = yield* Effect.exit(topoWaves(duplicate));
      expect(Exit.isFailure(cycleExit)).toBe(true);
      expect(Exit.isFailure(missingExit)).toBe(true);
      expect(Exit.isFailure(duplicateExit)).toBe(true);
    }),
  );
});
