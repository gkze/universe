/**
 * Declare the openpgp-card Rust crate for the Isomer planner.
 */
import { Files, invoke } from "@universe/isomer";

export const crate = invoke({
  tool: Files.requiredTool("cargo"),
  inputs: Files.workspace("."),
  arguments: ["build", "--locked", "--release", "-p", "openpgp-card-ssh-agent"],
  result: "Executable",
  targets: [],
});
export const cargoManifest = Files.source("Cargo.toml");
export const sources = Files.workspace("src");
