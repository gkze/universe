/**
 * Declare the oxlint-plugin-universe package for the Isomer planner.
 */
import { Files, invoke } from "@universe/isomer";

export const plugin = invoke({
  tool: Files.requiredTool("bun"),
  inputs: Files.workspace("."),
  arguments: ["test", "./src"],
  result: "Directory",
  targets: [],
});
export const packageManifest = Files.source("package.json");
export const sources = Files.workspace("src");
