/**
 * Declare the sequoia-secure-enclave Rust and Swift library for the Isomer
 * planner.
 */
import { Files, invoke } from "@universe/isomer";

export const library = invoke({
  tool: Files.requiredTool("cargo"),
  inputs: Files.workspace("."),
  arguments: ["build", "--locked", "--release", "-p", "sequoia-secure-enclave"],
  result: "Directory",
  targets: [],
});
export const cargoManifest = Files.source("Cargo.toml");
export const swiftManifest = Files.source("Package.swift");
export const sources = Files.workspace("src");
