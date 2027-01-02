/**
 * Keep project adapters outside the declaration graph, manifest interpreter
 * and evaluator. Check the Blood planner alongside its generated projection
 * so an adapter cannot acquire an opcode by regenerating the bindings.
 */
import * as Declarations from "#Declaration";
import * as Goals from "#Goals";
import * as Requests from "#Requests";
import * as Testing from "effected/bun/testing";
import * as Wire from "#Schema";
import { Effect, FileSystem } from "effect";
import { constructors, providers } from "#Construct";
import { expect, test } from "bun:test";
import { tokTypes, tokenizer } from "acorn";

// Check the dependencies of each layer, including type-only edges. Bootstrap
// is a manifest provider and the CLI admits its requests separately.
const graph = ["#Declaration", "#Schema"];
const routing = ["#Declaration", "acorn"];
const runtime = ["@universe/blood-effect/Runtime", "node:worker_threads", "#Native"];
const commands = ["effect/process", "effected/commands/Run"];
const dependencies = {
  Schema: [],
  Declaration: ["#Schema"],
  Goals: graph,
  Requests: graph,
  Declare: [...graph, "#Goals", "#Requests"],
  Construct: ["#Declaration", "#Bootstrap", "#Goals"],
  Interpret: [...routing, "#Construct"],
  Manifest: [...routing, "#Bootstrap", "#Interpret", "effected/files/AtomicFile"],
  Protocol: ["#Schema"],
  Client: ["#Declaration", "#Protocol", "#Requests", "#Rules"],
  Rules: [...graph, ...commands, "#Protocol", "#Frame", "#Generation"],
  Frame: [...runtime, "#Schema", "#Generation"],
  Evaluate: [...runtime, "#Frame"],
  Native: ["@universe/blood-effect/Runtime", "bun:ffi"],
  Platform: [],
  FileLock: ["node:fs/promises", "bun:ffi", "#Platform"],
  Scorecard: [],
  Generation: ["effected/files/AtomicFile", "#Platform", "#FileLock"],
  Bootstrap: [],
  Build: [
    ...commands,
    "#Bootstrap",
    "#Bindings",
    "#Generation",
    "#Platform",
    "effected/files/AtomicFile",
  ],
  Bindings: [
    ...commands,
    "#Generation",
    "#Platform",
    "#Projection",
    "@universe/blood-effect/Generate",
  ],
  Projection: ["#Schema", "@universe/blood-effect/Generate", "effect/process"],
  Digest: [],
  Activation: ["#ActivationApply", "#ActivationRecovery", "#ActivationStore", "#Digest"],
  ActivationApply: [
    "#ActivationGeneration",
    "#ActivationStore",
    "effected/files/AtomicFile",
    "#Digest",
  ],
  ActivationGeneration: ["#ActivationStore", "effected/files/AtomicFile", "#Digest"],
  ActivationRecovery: ["#ActivationApply", "#ActivationStore", "#Digest"],
  ActivationStore: ["#Digest", "node:os"],
  Checks: ["#Digest", "#Scorecard"],
  Composition: ["#Activation", "#CompositionConfig", "#CompositionPlan", "#Digest"],
  CompositionConfig: ["#Digest"],
  CompositionPlan: ["#CompositionConfig", "#Digest"],
  Remote: ["#Digest", "#Platform", "#Scorecard"],
  Sandbox: ["#Digest"],
};

// Tokenize before erasure. The TypeScript checker owns syntax. Acorn skips
// comments and decodes string escapes, including escaped module specifiers.
const tokens = (source: string) =>
  Array.from(tokenizer(source, { ecmaVersion: "latest", sourceType: "module" }), (token) => ({
    word: source.slice(token.start, token.end),
    literal:
      token.type === tokTypes.string && "value" in token && typeof token.value === "string"
        ? token.value
        : undefined,
  }));

const imports = (source: string) => {
  const words = tokens(source);
  return words.flatMap(({ word }, index) => {
    const next = words[index + 1];
    if ((word === "import" || word === "require") && next?.word === "(")
      return [words[index + 3]?.word === ")" ? words[index + 2]?.literal : undefined];

    if (word === "getBuiltinModule" && next?.word === "(")
      return [words[index + 3]?.word === ")" ? words[index + 2]?.literal : undefined];

    return (word === "from" || word === "import") && next?.literal !== undefined
      ? [next.literal]
      : [];
  });
};

const unexpected = (source: string, allowed: readonly string[]) =>
  imports(source)
    .map((name) => name ?? "<computed import>")
    .filter((name) => name !== "effect" && !allowed.includes(name));

Testing.effect("core modules depend only on other core modules and their runtime services", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    for (const [name, allowed] of Object.entries(dependencies)) {
      const source = yield* fs.readFileString(`${import.meta.dir}/${name}.ts`);
      expect(unexpected(source, allowed).map((path) => `${name} -> ${path}`)).toEqual([]);
    }
  }),
);

test("rejects adapters, re-exports and indirect bootstrap imports before type erasure", () => {
  const source = `
    // import "#Swift";
    import type { Product } from "#Swift";
    export { MacOS } from "@universe/isomer/Application";
    import "#Bootstrap";
    import("#Rules");
    import(provider);
  `;
  expect(unexpected(source, dependencies.Goals)).toEqual([
    "#Swift",
    "@universe/isomer/Application",
    "#Bootstrap",
    "#Rules",
    "<computed import>",
  ]);
  expect(unexpected('import { buildGoal } from "#Build"', dependencies.Client)).toEqual(["#Build"]);
  expect(unexpected('import { bootstrap } from "#Bootstrap"', dependencies.Construct)).toEqual([]);
  expect(
    unexpected(
      'const fs = process.getBuiltinModule("node:fs/promises");',
      dependencies.ActivationStore,
    ),
  ).toEqual(["node:fs/promises"]);
  expect(
    unexpected('const os = process.getBuiltinModule("node:os");', dependencies.ActivationStore),
  ).toEqual([]);
  expect(unexpected("const name = process.getBuiltinModule(specifier);", [])).toEqual([
    "<computed import>",
  ]);
});

test("the composition and request APIs expose separate primitives", () => {
  expect(Object.keys(Declarations)).toEqual(["Declaration"]);
  expect(Object.keys(Goals).toSorted()).toEqual(["Files", "action", "invoke", "materialize"]);
  expect(Object.keys(Goals.Files).toSorted()).toEqual([
    "requiredTool",
    "source",
    "text",
    "tool",
    "tree",
    "wasm",
    "workspace",
  ]);
  expect(Object.keys(Requests).toSorted()).toEqual(["plan", "realize"]);
  expect(Object.keys(constructors).toSorted()).toEqual([
    "Files.requiredTool",
    "Files.source",
    "Files.text",
    "Files.tree",
    "Files.workspace",
    "Object.freeze",
    "bootstrap",
    "invoke",
  ]);
  expect(providers).toEqual({
    "@universe/isomer": ["Files", "invoke"],
    "@universe/isomer/Bootstrap": ["bootstrap"],
  });
});

const instructions = [
  "Action",
  "Invoke",
  "Materialize",
  "RequiredTool",
  "Source",
  "Text",
  "Tool",
  "Tree",
  "Wasm",
  "Workspace",
];

// Read only the variant names of this flat record enum. Payload types and
// field agreement are checked by the compiler and the binding freshness gate.
const uncomment = (source: string) => source.replaceAll(/\/\/[^\n]*/gu, "");
const variants = (source: string) => {
  const declaration = /\benum\s+Instruction\s*\{(?<body>(?:[^{}]|\{[^{}]*\})*)\}/u.exec(
    uncomment(source),
  );
  return (declaration?.groups?.["body"] ?? "")
    .replaceAll(/\{[^{}]*\}/gu, "")
    .split(",")
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0)
    .toSorted();
};

const tags = (member: { readonly fields: object } | { readonly literal: string }) =>
  "fields" in member ? Object.keys(member.fields) : [member.literal];

const typeName = (match: RegExpExecArray) => match.groups?.["name"] ?? "";

Testing.effect("the planner and generated wire expose only reviewed artifact primitives", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const plan = yield* fs.readFileString(`${import.meta.dir}/plan.blood`);
    const protocol = yield* fs.readFileString(`${import.meta.dir}/protocol.blood`);
    const roots = Array.from(
      uncomment(protocol).matchAll(/\bbloodeffect\.declaration<\s*(?<name>\w+)\s*>/gu),
      typeName,
    );
    expect(roots.toSorted()).toEqual(Object.keys(Wire).toSorted());
    const plannerTypes = Array.from(
      uncomment(plan).matchAll(/\b(?:enum|struct)\s+(?<name>\w+)/gu),
      typeName,
    );
    expect(plannerTypes.filter((name) => roots.includes(name)).toSorted()).toEqual([
      "ArtifactKind",
      "Identity",
      "Instruction",
      "Planned",
      "Platform",
      "Platforms",
      "Proposal",
      "Requirement",
      "Step",
    ]);
    expect(variants(plan)).toEqual(instructions);
    expect(Wire.Instruction.members.flatMap((item) => tags(item)).toSorted()).toEqual(instructions);
    expect(Wire.ArtifactKind.members.map((item) => item.literal).toSorted()).toEqual([
      "Directory",
      "Executable",
      "File",
      "Receipt",
      "Tool",
    ]);
  }),
);

test("rejects project-specific instructions while allowing platform requirements", () => {
  const source = `
    enum Platform { MacOSARM64, LinuxARM64 }
    enum Instruction {
      Tool { path: str, platform: Platform }, // SwiftExecutable
      MacApplication, SwiftExecutable { name: str }, NewAdapter { input: str },
    }
  `;
  expect(variants(source).filter((tag) => !instructions.includes(tag))).toEqual([
    "MacApplication",
    "NewAdapter",
    "SwiftExecutable",
  ]);
});
