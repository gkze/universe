/**
 * Compose typed artifacts and execution requests for Client and the embedded
 * declaration program. Declaration records the graph without performing I/O.
 */
import type { Environment, Kind, PlanGoal, RealizeGoal } from "#Declaration";
import { Declaration } from "#Declaration";

export type Artifact<Output extends Kind> = Declaration<Output>;
type Tree = Artifact<"Directory">;

export const Files = {
  text: (content: string): Artifact<"File"> => new Declaration("File", { Text: { content } }),
  source: (path: string): Artifact<"File"> => new Declaration("File", { Source: { path } }),
  wasm: (path: string): Artifact<"Tool"> => new Declaration("Tool", { Wasm: { path } }),
  tool: (path: string, platform: Environment["execution"]): Artifact<"Tool"> =>
    new Declaration("Tool", { Tool: { path, platform } }),
  tree: (entries: Readonly<Record<string, Artifact<"File" | "Directory">>>): Tree => {
    const children = Object.entries(entries);
    return new Declaration(
      "Directory",
      { Tree: { names: children.map(([name]) => name) } },
      children.map(([, child]) => child),
    );
  },
};

export const Swift = {
  package: (path: string): { readonly product: (name: string) => Artifact<"Executable"> } => ({
    product: (product: string) =>
      new Declaration("Executable", { SwiftProduct: { package: path, product } }),
  }),
};

export const MacOS = {
  application: (app: {
    readonly executable: Artifact<"Executable">;
    readonly resources: Tree;
  }): Tree => new Declaration("Directory", "MacApplication", [app.executable, app.resources]),
};

export const action = (spec: {
  readonly executable: Artifact<"Tool">;
  readonly arguments: readonly string[];
  readonly inputs: Tree;
  readonly output: string;
}): Tree =>
  new Declaration(
    "Directory",
    { Action: { arguments: [...spec.arguments], output: spec.output } },
    [spec.executable, spec.inputs],
  );

export const materialize = (tree: Tree, destination: string): Artifact<"Receipt"> =>
  new Declaration("Receipt", { Materialize: { destination } }, [tree]);

export const plan = (artifact: Artifact<Kind>, platforms: Environment): PlanGoal =>
  Object.freeze({ target: "plan", artifact, platforms: Object.freeze({ ...platforms }) });

// Snapshot only the declared paths. Materializations stay beneath the private state root.
export const realize = (
  goal: PlanGoal,
  workspace: { readonly state: string; readonly sources: string },
): RealizeGoal =>
  Object.freeze({
    target: "realize",
    plan: goal,
    state: workspace.state,
    sources: workspace.sources,
  });
