import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Result } from "effect";
import { buildSwiftTargets, prepareResources, resourceBundles } from "#ReleaseResources";
import { ScriptedSpawner } from "effected/commands/ScriptedSpawner";
import { expect } from "bun:test";

// Reduced SwiftPM 6.4 dump-pif records. Display names, GUIDs and product
// names differ. A testable object may also have the executable's name.
const product =
  (kind: string) =>
  (guid: string, name: string, dependencies: readonly string[] = []) => ({
    type: "target",
    contents: {
      guid,
      type: "standard",
      name: `${name}-product`,
      productTypeIdentifier: `com.apple.product-type.${kind}`,
      buildConfigurations: [
        {
          name: "Release",
          buildSettings: {
            TARGET_NAME: name,
            PRODUCT_NAME: "$(TARGET_NAME)",
            PACKAGE_RESOURCE_TARGET_KIND: kind === "bundle" ? "resource" : "regular",
          },
        },
      ],
      dependencies: dependencies.map((child) => ({
        guid: child,
        platformFilters: child === "other" ? [{ platform: "ios" }] : [],
      })),
    },
  });
const tool = product("tool");
const resource = product("bundle");
const app = tool("app", "Program", ["lib", "other"]);
const lib = product("library.static")("lib", "Logic", ["resources"]);
const resources = resource("resources", "Example_Logic");
const graph = [
  app,
  product("object")("testing", "Program", ["tests"]),
  tool("helper", "Helper", ["resources"]),
  lib,
  resources,
  resource("tests", "Example_Tests"),
  resource("other", "Example_Other"),
];

Testing.effect("selects only the transitive macOS resources of shipped executables once", () =>
  Effect.gen(function* () {
    const selected = yield* resourceBundles(JSON.stringify(graph), ["Program", "Helper"]);
    expect(selected).toEqual(["Example_Logic.bundle"]);
  }),
);

Testing.effect("stops at host tools but keeps shared resources reachable from the app", () =>
  Effect.gen(function* () {
    const host = product("tool.host-build")("plugin", "Host", ["binary", "private", "resources"]);
    const pluginGraph = [host, resource("private", "Build_Only"), resources];
    const program = (edges: readonly string[]) =>
      resourceBundles(JSON.stringify([tool("app", "Program", edges), ...pluginGraph]), ["Program"]);
    expect(yield* program(["plugin"])).toEqual([]);
    expect(yield* program(["plugin", "resources"])).toEqual(["Example_Logic.bundle"]);
    const missing = yield* Effect.result(program(["plugin", "binary"]));
    expect(Result.isFailure(missing)).toBe(true);
  }),
);

const duplicate = resource("resources", "Example_Logic");
duplicate.contents.buildConfigurations.push(
  ...resource("resources", "Stale").contents.buildConfigurations,
);

for (const [failure, targets] of Object.entries({
  "missing product": [lib, resources],
  "ambiguous executable": [...graph, tool("tool", "Program")],
  "missing transitive resource": [app, lib],
  "ambiguous release settings": [app, lib, duplicate],
  "duplicate target": [...graph, lib],
  "escaping name": [app, lib, resource("resources", "../Outside")],
  "case collision": [
    ...graph,
    resource("alt", "example_logic"),
    tool("addon", "Companion", ["alt"]),
  ],
})) {
  Testing.effect(`rejects SwiftPM output with ${failure}`, () =>
    Effect.gen(function* () {
      const roots = failure === "case collision" ? ["Program", "Companion"] : ["Program"];
      const result = yield* Effect.result(resourceBundles(JSON.stringify(targets), roots));
      expect(Result.isFailure(result)).toBe(true);
    }),
  );
}

const commands = (bin: string) =>
  ScriptedSpawner.make((command, args) => {
    expect(command).toBe("swift");
    if (args.includes("dump-pif")) {
      return { stdout: JSON.stringify(graph) };
    }
    return args.includes("--show-bin-path") ? { stdout: bin } : {};
  });

Testing.effect("refreshes only declared outputs and leaves obsolete sibling bundles out", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.realPath(yield* Testing.temporaryDirectory);
    const bin = `${root}/.build/out/Products/Release`;
    const current = `${bin}/Example_Logic.bundle`;
    const stale = `${bin}/Obsolete.bundle`;
    yield* fs.makeDirectory(`${current}/old`, { recursive: true });
    yield* fs.makeDirectory(stale);
    const spawner = commands(bin);
    const plan = yield* prepareResources(root, ["Program"]).pipe(Effect.provide(spawner.layer));
    expect(plan.resources).toEqual([current]);
    expect(yield* fs.exists(current)).toBe(false);
    expect(yield* fs.exists(stale)).toBe(true);
    expect(spawner.spawns.every(({ args }) => args.includes("--force-resolved-versions"))).toBe(
      true,
    );
    const missing = yield* buildSwiftTargets(root, ["Program"]).pipe(
      Effect.provide(spawner.layer),
      Effect.result,
    );
    expect(Result.isFailure(missing)).toBe(true);
  }),
);

Testing.effect("never clears resources outside this package's SwiftPM scratch", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.realPath(yield* Testing.temporaryDirectory);
    const external = `${root}/other/Release`;
    const bundle = `${external}/Example_Logic.bundle`;
    yield* fs.makeDirectory(bundle, { recursive: true });
    yield* fs.makeDirectory(`${root}/.build`);
    const link = `${root}/.build/Release`;
    yield* fs.symlink(external, link);
    for (const bin of [external, link]) {
      const result = yield* prepareResources(root, ["Program"]).pipe(
        Effect.provide(commands(bin).layer),
        Effect.result,
      );
      expect(Result.isFailure(result)).toBe(true);
      expect(yield* fs.exists(bundle)).toBe(true);
    }
  }),
);
