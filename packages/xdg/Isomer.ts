/**
 * Declare the xdg policy package for the Isomer planner.
 */
import { Files, invoke } from "@universe/isomer";

export const packageManifest = Files.source("package.json");
export const sources = Files.workspace("src");
export const test = invoke({
  tool: Files.requiredTool("bun"),
  inputs: Files.workspace("."),
  arguments: ["test", "./src"],
  result: "Directory",
  targets: [],
});
