/**
 * Declare the Universe CLI application for the Isomer planner.
 */
import { Files, invoke } from "@universe/isomer";

export const cli = invoke({
  tool: Files.requiredTool("bun"),
  inputs: Files.workspace("."),
  arguments: ["test", "./src"],
  result: "Directory",
  targets: [],
});
export const packageManifest = Files.source("package.json");
export const sources = Files.workspace("src");
