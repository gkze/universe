/**
 * Declare the json-schema Blood package for the Isomer planner.
 */
import { Files, invoke } from "@universe/isomer";

export const check = invoke({
  tool: Files.requiredTool("blood"),
  inputs: Files.workspace("."),
  arguments: ["check", "jsonschema"],
  result: "Directory",
  targets: [],
});
export const manifest = Files.source("package.blood");
export const sources = Files.workspace("src");
