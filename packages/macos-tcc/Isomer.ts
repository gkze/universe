/**
 * Declare the macos-tcc SwiftPM targets for the Isomer planner. SwiftPM owns
 * dependency resolution and target membership; Isomer names the CLI product,
 * source directories and policy schema.
 */
import { Files, invoke } from "@universe/isomer";

export const cli = invoke({
  tool: Files.requiredTool("swift"),
  inputs: Files.workspace("."),
  arguments: ["build", "--product", "tcctool"],
  result: "Executable",
  targets: [],
});
export const manifest = Files.source("Package.swift");
export const resolved = Files.source("Package.resolved");
export const policySchema = Files.source("config.schema.json");
export const sources = Files.tree({
  core: Files.workspace("src/TCCAuditCore"),
  cli: Files.workspace("src/tcctool"),
  tests: Files.workspace("tests/TCCAuditTests"),
});
