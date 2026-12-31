/**
 * Declare the build-volume SwiftPM package for the Isomer planner.
 */
import { Files, invoke } from "@universe/isomer";

export const cli = invoke({
  tool: Files.requiredTool("swift"),
  inputs: Files.workspace("."),
  arguments: ["build", "--configuration", "release"],
  result: "Executable",
  targets: [],
});
export const swiftManifest = Files.source("Package.swift");
export const packageManifest = Files.source("package.json");
export const sources = Files.workspace("src");
