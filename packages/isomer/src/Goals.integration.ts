/**
 * Send Goals through Client to the Blood planner and owner. Check identity,
 * shared execution, platform requirements and refusals for ambiguous trees.
 */
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem } from "effect";
import { Files, action, materialize } from "#Goals";
import { plan, realize } from "#Requests";
import { Platform } from "#Schema";
import { evaluate } from "#Client";
import { expect } from "bun:test";

const inputs = 2;
const last = -1;
const mac = { execution: "MacOSARM64", target: "MacOSARM64" } as const;

const generator = (platform: typeof Platform.Type) =>
  action({
    executable: Files.tool("bin/generator", platform),
    inputs: Files.tree({ input: Files.source("data/input") }),
    arguments: ["input"],
    output: "result",
  });

Testing.effect("generator plans distinguish the execution platform from the target", () =>
  Effect.gen(function* () {
    const platforms = { execution: "LinuxARM64", target: "LinuxX86_64" } as const;
    const result = yield* evaluate(plan(generator("LinuxARM64"), platforms));
    expect(result.proposal.platforms).toEqual(platforms);
    expect(result.steps.at(last)).toEqual({
      dependencies: [0, inputs],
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
      const linux = { execution: "LinuxX86_64", target: "LinuxARM64" } as const;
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
    const platforms = { execution: "LinuxARM64", target: "LinuxX86_64" } as const;
    const mutable = { ...platforms };
    const goal = plan(generator("LinuxARM64"), mutable);
    Object.assign(mutable, mac);
    const first = yield* evaluate(goal);
    expect(first.proposal.platforms).toEqual(platforms);
    Object.assign(first.proposal.instructions, [{ Text: { content: "changed" } }]);
    const second = yield* evaluate(goal);
    expect(second.proposal.instructions[0]).toEqual({
      Tool: { path: "bin/generator", platform: "LinuxARM64" },
    });
  }),
);

const sharedSource = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const state = yield* Testing.temporaryDirectory;
  const sources = yield* Testing.temporaryDirectory;
  const original = `${sources}/original`;
  yield* fs.writeFileString(original, "hello");
  const nested = Files.tree({ source: Files.source("original") });
  const tree = Files.tree({ nested, literal: Files.text("literal") });
  const goal = plan(materialize(tree, "out"), mac);
  return { fs, state, original, request: evaluate(realize(goal, { state, sources })) };
});

Testing.effect("public goals share execution until a source changes", () =>
  Effect.gen(function* () {
    const { fs, state, original, request } = yield* sharedSource;
    const [first, second] = yield* Effect.all([request, request], { concurrency: "unbounded" });
    expect(second).toEqual({ ...first, reused: !first.reused });
    yield* fs.writeFileString(original, "changed");
    expect((yield* request).id).not.toBe(first.id);
    yield* fs.remove(original);
    yield* fs.symlink(`${state}/store/owner.db`, original);
    expect(yield* Effect.flip(request)).toMatchObject({ error: "InvalidRequest" });
  }),
);

Testing.effect(
  "a snapshot preserves the full plain proposal budget and rejects a different job",
  () =>
    Effect.gen(function* () {
      const state = yield* Testing.temporaryDirectory;
      const sources = yield* Testing.temporaryDirectory;
      const size = 65_400;
      const goal = plan(Files.text("x".repeat(size)), mac);
      const first = yield* evaluate(realize(goal, { state, sources }));
      const pin = { state, sources, snapshot: first.id };
      expect(yield* evaluate(realize(goal, pin))).toEqual({ ...first, reused: true });
      const changed = plan(Files.text("other"), mac);
      const other = evaluate(realize(changed, pin));
      expect(yield* Effect.flip(other)).toMatchObject({
        error: "InvalidRequest",
      });
    }),
);

const families = Platform.members.map((member) => member.literal);
const pairs = families.flatMap((execution) => families.map((target) => ({ execution, target })));

const guardedSource = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const state = yield* Testing.temporaryDirectory;
  const sources = yield* Testing.temporaryDirectory;
  const selector = "src/Targets.ts";
  const nested = "src/package.json";
  yield* fs.makeDirectory(`${sources}/src`);
  yield* fs.writeFileString(`${sources}/data`, "answer");
  const goal = plan(Files.source("data"), mac);
  const request = evaluate(
    realize(goal, {
      state,
      sources,
      reads: [
        { File: { path: selector, digest: Bun.SHA256.hash("old", "hex") } },
        { Absent: { path: nested } },
      ],
    }),
  );
  return {
    fs,
    request,
    select: (text: string) => fs.writeFileString(`${sources}/${selector}`, text),
    nested: `${sources}/${nested}`,
  };
});

Testing.effect("a realization captures its read grant once and retains frozen observations", () =>
  Effect.sync(() => {
    const initial = { Absent: { path: "absent" } };
    const values = [[initial], []];
    const goal = realize(plan(Files.text("data"), mac), {
      sources: "/input",
      state: "/state",
      get reads() {
        return values.shift() ?? [];
      },
    });
    initial.Absent.path = "changed";
    expect(goal.reads).toEqual([{ Absent: { path: "absent" } }]);
    expect(Object.isFrozen(goal.reads)).toBe(true);
    expect(Object.isFrozen(goal.reads?.[0])).toBe(true);
  }),
);

Testing.effect("a changed selector cannot admit the old request", () =>
  Effect.gen(function* () {
    const { request, select } = yield* guardedSource;
    yield* select("new");
    expect(yield* Effect.flip(request)).toMatchObject({ error: "InvalidRequest" });
    yield* select("old");
    expect((yield* request).reused).toBe(false);
  }),
);

Testing.effect("restore requires a current absence witness, even for a dangling link", () =>
  Effect.gen(function* () {
    const { fs, request, nested, select } = yield* guardedSource;
    yield* select("old");
    const first = yield* request;
    for (const create of [
      fs.writeFileString(nested, ""),
      fs.writeFileString(nested, "{}"),
      fs.symlink("missing", nested),
    ]) {
      yield* create;
      expect(yield* Effect.flip(request)).toMatchObject({ error: "InvalidRequest" });
      yield* fs.remove(nested);
    }
    expect(yield* request).toEqual({ ...first, reused: true });
  }),
);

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

const leafTree = () => Files.tree({ leaf: Files.text("bytes") });
const siblingPlan = (left: ReturnType<typeof leafTree>, right: ReturnType<typeof leafTree>) =>
  plan(Files.tree({ left, right }), mac);

Testing.effect("a shared subtree preserves each occurrence and the same plan as a fresh tree", () =>
  Effect.gen(function* () {
    const shared = leafTree();
    const actual = yield* evaluate(siblingPlan(shared, shared));
    const reference = yield* evaluate(siblingPlan(leafTree(), leafTree()));
    const rightRoot = 3;
    expect(actual).toEqual(reference);
    expect(actual.steps.at(last)?.dependencies).toEqual([1, rightRoot]);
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
