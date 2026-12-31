/**
 * Declare the blood-effect Rust emitter and TypeScript bindings for the Isomer
 * planner.
 */
import { Files, invoke } from "@universe/isomer";

export const emitter = invoke({
  tool: Files.requiredTool("cargo"),
  inputs: Files.workspace("."),
  arguments: ["build", "--locked", "--release", "-p", "blood-effect"],
  result: "Executable",
  targets: [],
});
export const cargoManifest = Files.source("Cargo.toml");
export const packageManifest = Files.source("package.json");
export const sources = Files.workspace("src");
