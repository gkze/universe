/**
 * Compose inert, typed artifacts for project libraries and the embedded
 * declaration program. Requests selects an evaluation policy separately.
 */
import { Declaration } from "#Declaration";
import type { Environment } from "#Declaration";

export type { Declaration } from "#Declaration";
type Tree = Declaration<"Directory">;

export const Files = {
  text: (content: string): Declaration<"File"> => new Declaration("File", { Text: { content } }),
  source: (path: string): Declaration<"File"> => new Declaration("File", { Source: { path } }),
  workspace: (path: string): Tree => new Declaration("Directory", { Workspace: { path } }),
  requiredTool: (name: string): Declaration<"Tool"> =>
    new Declaration("Tool", { RequiredTool: { name } }),
  wasm: (path: string): Declaration<"Tool"> => new Declaration("Tool", { Wasm: { path } }),
  tool: (path: string, platform: Environment["execution"]): Declaration<"Tool"> =>
    new Declaration("Tool", { Tool: { path, platform } }),
  tree: (
    entries: Readonly<Record<string, Declaration<"File" | "Directory" | "Executable">>>,
  ): Tree => {
    const children = Object.entries(entries);
    return new Declaration(
      "Directory",
      { Tree: { names: children.map(([name]) => name) } },
      children.map(([, child]) => child),
    );
  },
};

// A native invocation describes a requested result without presuming the
// tool's location, selection rules, or authority to resolve either.
export const invoke = <Output extends "Executable" | "Directory">(spec: {
  readonly tool: Declaration<"Tool">;
  readonly inputs: Tree;
  readonly arguments: readonly string[];
  readonly result: Output;
  readonly targets: readonly Environment["target"][];
}): Declaration<Output> =>
  new Declaration(
    spec.result,
    { Invoke: { arguments: [...spec.arguments], result: spec.result, targets: [...spec.targets] } },
    [spec.tool, spec.inputs],
  );

export const action = (spec: {
  readonly executable: Declaration<"Tool">;
  readonly arguments: readonly string[];
  readonly inputs: Tree;
  readonly output: string;
}): Tree =>
  new Declaration(
    "Directory",
    { Action: { arguments: [...spec.arguments], output: spec.output } },
    [spec.executable, spec.inputs],
  );

export const materialize = (tree: Tree, destination: string): Declaration<"Receipt"> =>
  new Declaration("Receipt", { Materialize: { destination } }, [tree]);
