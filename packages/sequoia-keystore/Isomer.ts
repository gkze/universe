/**
 * Declare the sequoia-keystore workspace for the Isomer planner.
 */
import { Files, invoke } from "@universe/isomer";

export const keystore = invoke({
  tool: Files.requiredTool("cargo"),
  inputs: Files.workspace("."),
  arguments: ["build", "--locked", "--release"],
  result: "Directory",
  targets: [],
});
export const cargoManifest = Files.source("Cargo.toml");
