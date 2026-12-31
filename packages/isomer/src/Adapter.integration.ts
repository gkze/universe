/**
 * Exercise the Swift and macOS recipes through the same planner and
 * admission path used by generic goals. Inspect the resulting graph
 * without resolving tools, compiling sources or creating an app.
 */
import * as Testing from "effected/bun/testing";
import { Files, materialize } from "#Goals";
import { plan, realize } from "#Requests";
import { Effect } from "effect";
import { MacOS } from "#Application";
import { Swift } from "#Swift";
import { evaluate } from "#Client";
import { expect } from "bun:test";

const mac = { execution: "MacOSARM64", target: "MacOSARM64" } as const;
const selection = { package: "Examples/Clock", kind: "Product", name: "Clock App" } as const;
const inputsForBundle = {
  bundler: Files.requiredTool("bundle"),
  executable: Swift.executable(selection),
  resources: Files.tree({ LICENSE: Files.source("Examples/Clock/LICENSE") }),
};
const application = MacOS.application(inputsForBundle);

const workspace = 2;
const binary = 3;
const file = 4;
const resources = 5;
const inputs = 6;
const bundle = 7;

Testing.effect("application plans retain both tools, the project and the resources", () =>
  Effect.gen(function* () {
    const goal = plan(materialize(yield* application, "Applications/Clock.app"), mac);
    const { steps, proposal } = yield* evaluate(goal);
    expect(proposal.instructions).toEqual([
      { RequiredTool: { name: "bundle" } },
      { RequiredTool: { name: "swift" } },
      { Workspace: { path: "Examples/Clock" } },
      {
        Invoke: {
          arguments: ["build", "--product", "Clock App"],
          result: "Executable",
          targets: [],
        },
      },
      { Source: { path: "Examples/Clock/LICENSE" } },
      { Tree: { names: ["LICENSE"] } },
      { Tree: { names: ["executable", "resources"] } },
      {
        Invoke: {
          arguments: ["executable", "resources"],
          result: "Directory",
          targets: ["MacOSARM64"],
        },
      },
      { Materialize: { destination: "Applications/Clock.app" } },
    ]);
    expect(steps.map((step) => [step.kind, step.requirement, step.dependencies])).toEqual([
      ["Tool", "Observe", []],
      ["Tool", "Observe", []],
      ["Directory", "Observe", []],
      ["Executable", "Isolate", [1, workspace]],
      ["File", "Observe", []],
      ["Directory", "Pure", [file]],
      ["Directory", "Pure", [binary, resources]],
      ["Directory", "Isolate", [0, inputs]],
      ["Receipt", "Reconcile", [bundle]],
    ]);
    expect(steps.every((step) => step.identity === "Pending")).toBe(true);
  }),
);

Testing.effect("a bundle requires a supported target and cannot authorize its own execution", () =>
  Effect.gen(function* () {
    const app = yield* application;
    const invalid = plan(app, { ...mac, target: "LinuxARM64" });
    expect(yield* Effect.flip(evaluate(invalid))).toMatchObject({ error: "InvalidRequest" });
    const state = yield* Testing.temporaryDirectory;
    const sources = yield* Testing.temporaryDirectory;
    const request = realize(plan(app, mac), { state, sources });
    expect(yield* Effect.flip(evaluate(request))).toMatchObject({ error: "Unavailable" });
  }),
);

Testing.effect("invalid executable selectors or project roots cannot form a plan", () =>
  Effect.gen(function* () {
    for (const overrides of [{ name: "" }, { name: "a\0b" }, { package: "../outside" }]) {
      const executable = Swift.executable({ ...selection, ...overrides });
      const request = plan(executable, mac);
      expect(yield* Effect.flip(evaluate(request))).toMatchObject({
        error: "InvalidRequest",
      });
    }
  }),
);

Testing.effect("a file cannot substitute for either typed application input", () =>
  Effect.gen(function* () {
    const plain = Files.text("wrong kind");
    for (const override of [
      { executable: plain },
      { resources: plain },
      { bundler: plain },
      { executable: { kind: "Executable" } },
    ]) {
      // @ts-expect-error Untyped callers must also be refused before the tree erases the input roles.
      const malformed = MacOS.application({ ...inputsForBundle, ...override });
      expect(yield* Effect.flip(malformed)).toMatchObject({ _tag: "InvalidApplication" });
    }
  }),
);

Testing.effect("application construction validates and uses the same input", () =>
  Effect.gen(function* () {
    let reads = 0;
    const app = yield* MacOS.application({
      ...inputsForBundle,
      get executable() {
        reads += 1;
        return inputsForBundle.executable;
      },
    });
    expect(app.kind).toBe("Directory");
    expect(reads).toBe(1);
  }),
);
