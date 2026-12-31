/**
 * Declare the zed-blood Zed extension crate for the Isomer planner.
 */
import { Files, invoke } from "@universe/isomer";

export const extension = invoke({
  tool: Files.requiredTool("cargo"),
  inputs: Files.workspace("."),
  arguments: ["build", "--locked", "--release", "--target", "wasm32-wasip2", "-p", "zed-blood"],
  result: "Directory",
  targets: [],
});
export const cargoManifest = Files.source("Cargo.toml");
export const sources = Files.workspace("src");
