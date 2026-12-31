/**
 * Describe SwiftPM executable selections for callers and SwiftDiscovery.
 * Both use the same command and workspace. SwiftPM owns membership and
 * dependency resolution. A plan alone grants no right to run the tool.
 */
import { Files, invoke } from "#Goals";
import type { Declaration } from "#Goals";

const selectors = { Product: "--product", Target: "--target" } as const;
type Selection = {
  readonly package: string;
  readonly kind: keyof typeof selectors;
  readonly name: string;
};

// SwiftDiscovery serializes these values into restricted project modules.
export const executableRecipe = (selection: Selection) =>
  ({
    tool: "swift",
    inputs: selection.package,
    arguments: ["build", selectors[selection.kind], selection.name],
    result: "Executable",
    targets: [],
  }) as const;

export const Swift = {
  executable: (selection: Selection): Declaration<"Executable"> => {
    const { tool, inputs, ...command } = executableRecipe(selection);
    return invoke({ ...command, tool: Files.requiredTool(tool), inputs: Files.workspace(inputs) });
  },
};
