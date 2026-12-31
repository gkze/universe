/**
 * Check the project manifest against SwiftPM without building the CLI.
 * Exercise Isomer's separate source admission with Meerkat's real license.
 */
import * as Isomer from "#Isomer";
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path } from "effect";
import { Files, materialize } from "@universe/isomer";
import { plan, realize } from "@universe/isomer/Requests";
import { products, targets } from "#SwiftExecutables";
import { evaluate } from "@universe/isomer/Client";
import { expect } from "bun:test";
import { manifest } from "@universe/isomer/Manifest";
import { swiftExecutables } from "@universe/isomer/SwiftDiscovery";

const last = -1;
const mac = { execution: "MacOSARM64", target: "MacOSARM64" } as const;
const project = Effect.gen(function* () {
  const path = yield* Path.Path;
  const file = yield* path.fromFileUrl(new URL(import.meta.resolve("#Isomer")));
  return { sources: path.dirname(file), state: yield* Testing.temporaryDirectory };
});

Testing.effect("generated handles exclude unavailable executable names", () =>
  Effect.sync(() => {
    // @ts-expect-error MeerkatApp is an executable target, not a declared product.
    expect(products.MeerkatApp).toBeUndefined();
    // @ts-expect-error A library cannot supply the executable for a bundle.
    expect(targets.MeerkatKit).toBeUndefined();
  }),
);

Testing.effect("planning preserves SwiftPM selectors and grants no execution", () =>
  Effect.gen(function* () {
    const workspace = yield* project;
    yield* swiftExecutables(workspace.sources, "check");
    for (const [artifact, flag, name] of [
      [Isomer.cli, "--product", "meerkat"],
      [Isomer.appExecutable, "--target", "MeerkatApp"],
      [targets.meerkat, "--target", "meerkat"],
    ] as const) {
      const goal = plan(artifact, mac);
      const result = yield* evaluate(goal);
      expect(result.proposal.instructions).toEqual([
        { RequiredTool: { name: "swift" } },
        { Workspace: { path: "." } },
        { Invoke: { arguments: ["build", flag, name], result: "Executable", targets: [] } },
      ]);
      expect(result.steps).toEqual([
        { kind: "Tool", requirement: "Observe", dependencies: [], identity: "Pending" },
        { kind: "Directory", requirement: "Observe", dependencies: [], identity: "Pending" },
        { kind: "Executable", requirement: "Isolate", dependencies: [0, 1], identity: "Pending" },
      ]);
      const request = realize(goal, workspace);
      expect(yield* Effect.flip(evaluate(request))).toMatchObject({ error: "Unavailable" });
    }
  }),
);

Testing.effect("source paths start beside the declaring manifest", () =>
  Effect.gen(function* () {
    const workspace = yield* project;
    const fs = yield* FileSystem.FileSystem;
    const delivery = Files.tree({ LICENSE: Isomer.license }).pipe((tree) =>
      materialize(tree, "licenses"),
    );
    const request = evaluate(realize(plan(delivery, mac), workspace));
    const first = yield* request;
    expect(yield* fs.readFile(`${first.destination}/LICENSE`)).toEqual(
      yield* fs.readFile(`${import.meta.dir}/../LICENSE`),
    );
    expect(yield* request).toEqual({ ...first, reused: true });
  }),
);

const exportedGoals = [
  "appBundleInputs",
  "appExecutable",
  "cli",
  "daemonExecutable",
  "kitLibrary",
  "license",
  "manifestMetadata",
  "networkFilterExtension",
  "networkFilterInputs",
  "networkFilterTests",
  "runtimeBindings",
  "runtimeInputs",
  "runtimeLibrary",
];

const verifyGoal = (sources: string, name: string) =>
  Effect.gen(function* () {
    const { evidence, value } = yield* manifest(sources, name);
    expect(evidence.name).toBe(name);
    expect("kind" in value).toBe(true);
    if (!("kind" in value)) {
      return;
    }
    const result = yield* evaluate(plan(value, mac));
    expect(result.proposal.expected).toBe(value.kind);
    expect(result.steps.at(last)?.kind).toBe(value.kind);
  });

Testing.effect(
  "every exported goal loads, plans and validates through the manifest interpreter",
  () =>
    Effect.gen(function* () {
      const { sources } = yield* project;
      expect(Object.keys(Isomer).toSorted()).toEqual(exportedGoals);
      yield* Effect.forEach(exportedGoals, (name) => verifyGoal(sources, name), { discard: true });
    }),
);

Testing.effect("inspection accounts for generated handles and package aliases", () =>
  Effect.gen(function* () {
    const { sources } = yield* project;
    const { evidence } = yield* manifest(sources, "appExecutable");
    expect(Object.keys(evidence.files)).toEqual([
      "Isomer.ts",
      "package.json",
      "src/SwiftExecutables.ts",
    ]);
    expect(evidence.absent).toEqual(["src/package.json"]);
  }),
);
