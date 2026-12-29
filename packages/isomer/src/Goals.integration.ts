/**
 * Send Goals through Client to the Blood planner. Check that callers see
 * stable identities, platform requirements and refusals for ambiguous trees.
 */
import * as Testing from "effected/bun/testing";
import { Files, MacOS, Swift, action, materialize, plan } from "#Goals";
import { Effect } from "effect";
import { Platform } from "#Schema";
import { evaluate } from "#Client";
import { expect } from "bun:test";

const resources = 2;
const bundle = 3;
const last = -1;
const mac = { execution: "MacOSArm64", target: "MacOSArm64" } as const;
const app = MacOS.application({
  executable: Swift.package("packages/meerkat").product("MeerkatApp"),
  resources: Files.tree({ LICENSE: Files.source("packages/meerkat/LICENSE") }),
});

Testing.effect("a bundle and materialization describe work without granting execution", () =>
  Effect.gen(function* () {
    const goal = materialize(app, "Applications/Meerkat.app");
    const result = yield* evaluate(plan(goal, mac));
    expect(result.steps.map((step) => [step.kind, step.requirement, step.dependencies])).toEqual([
      ["Executable", "Isolate", []],
      ["File", "Observe", []],
      ["Directory", "Pure", [1]],
      ["Directory", "Isolate", [0, resources]],
      ["Receipt", "Reconcile", [bundle]],
    ]);
    expect(result.steps.every((step) => step.identity === "Pending")).toBe(true);
    const invalid = plan(app, { ...mac, target: "LinuxArm64" });
    expect(yield* Effect.flip(evaluate(invalid))).toMatchObject({ error: "InvalidRequest" });
  }),
);

const generator = (platform: typeof Platform.Type) =>
  action({
    executable: Files.tool("bin/openapi-blood", platform),
    inputs: Files.tree({ "api.yaml": Files.source("spec/antfly.yaml") }),
    arguments: ["api.yaml", "antflysdk", "client"],
    output: "client",
  });

Testing.effect("generator plans distinguish the execution platform from the target", () =>
  Effect.gen(function* () {
    const platforms = { execution: "LinuxArm64", target: "LinuxX86_64" } as const;
    const result = yield* evaluate(plan(generator("LinuxArm64"), platforms));
    expect(result.proposal.platforms).toEqual(platforms);
    expect(result.steps.at(last)).toEqual({
      dependencies: [0, resources],
      identity: "Pending",
      kind: "Directory",
      requirement: "Isolate",
    });
  }),
);

Testing.effect(
  "literal trees have portable content identities independent of insertion order",
  () =>
    Effect.gen(function* () {
      const file = Files.text("雪");
      const first = Files.tree({ alpha: file, beta: Files.tree({}) });
      const second = Files.tree({ beta: Files.tree({}), alpha: file });
      const linux = { execution: "LinuxX86_64", target: "LinuxArm64" } as const;
      const before = yield* evaluate(plan(first, mac));
      const after = yield* evaluate(plan(second, linux));
      expect(before.steps.at(last)?.identity).toEqual(after.steps.at(last)?.identity);
      const id = before.steps.at(last)?.identity;
      expect(id === "Pending" ? undefined : id?.Content.sha256).toMatch(/^[a-f0-9]{64}$/u);
    }),
);

Testing.effect("aliasing entries fail through the native planner", () =>
  Effect.gen(function* () {
    const file = Files.text("same");
    const bad = Files.tree({ Name: file, name: file });
    const collision = plan(bad, mac);
    expect(yield* Effect.flip(evaluate(collision))).toMatchObject({ error: "InvalidRequest" });
  }),
);

Testing.effect("a plan snapshots its inputs and isolates results", () =>
  Effect.gen(function* () {
    const platforms = { execution: "LinuxArm64", target: "LinuxX86_64" } as const;
    const mutable = { ...platforms };
    const goal = plan(generator("LinuxArm64"), mutable);
    Object.assign(mutable, mac);
    const first = yield* evaluate(goal);
    expect(first.proposal.platforms).toEqual(platforms);
    Object.assign(first.proposal.instructions, ["MacApplication"]);
    const second = yield* evaluate(goal);
    expect(second.proposal.instructions[0]).toEqual({
      Tool: { path: "bin/openapi-blood", platform: "LinuxArm64" },
    });
  }),
);

const families = Platform.members.map((member) => member.literal);
const pairs = families.flatMap((execution) => families.map((target) => ({ execution, target })));

Testing.effect("only the worker family can satisfy the generator on every target", () =>
  Effect.gen(function* () {
    for (const pair of pairs) {
      for (const platform of families) {
        const query = evaluate(plan(generator(platform), pair));
        if (platform === pair.execution) {
          expect((yield* query).proposal.platforms).toEqual(pair);
        } else {
          expect(yield* Effect.flip(query)).toMatchObject({ error: "InvalidRequest" });
        }
      }
    }
  }),
);

Testing.effect("admission refuses exponential expansion before serializing the graph", () =>
  Effect.gen(function* () {
    const levels = 40;
    let tree = Files.tree({});
    for (let level = 0; level < levels; level += 1) {
      tree = Files.tree({ left: tree, right: tree });
    }
    const huge = plan(tree, mac);
    expect(yield* Effect.flip(evaluate(huge))).toMatchObject({ error: "Limit" });
  }),
);

Testing.effect("tree names and children come from the same enumeration", () =>
  Effect.gen(function* () {
    const children = { alpha: Files.text("A"), beta: Files.text("B") };
    const orders = [
      ["alpha", "beta"],
      ["beta", "alpha"],
    ];
    const varying = new Proxy(children, { ownKeys: () => orders.shift() ?? [] });
    const expected = yield* evaluate(plan(Files.tree(children), mac));
    const varied = plan(Files.tree(varying), mac);
    expect(yield* evaluate(varied)).toEqual(expected);
  }),
);
