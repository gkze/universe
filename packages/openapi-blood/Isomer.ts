/**
 * Declare the OpenAPI Blood generator and its compiler inputs for the Isomer
 * planner. Blood owns the package graph and lock; Isomer names the executable
 * artifact and the files that identify it.
 */
import { Files, invoke } from "@universe/isomer";

export const generator = invoke({
  tool: Files.requiredTool("blood"),
  inputs: Files.workspace("."),
  arguments: ["build", "openapiblood.main", "--release", "--frozen"],
  result: "Executable",
  targets: [],
});
export const compiler = Files.source("src/main.blood");
export const manifest = Files.source("package.blood");
export const packageJson = Files.source("package.json");
export const sources = Files.workspace("src");
