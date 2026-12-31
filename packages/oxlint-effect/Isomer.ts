/**
 * Declare the Oxlint Node-API addon for the Isomer planner. The native crate,
 * generated loader and declarations, and TypeScript wrapper stay separate so
 * a wrapper edit never implies native recompilation.
 */
import { Files, invoke } from "@universe/isomer";

export const addon = invoke({
  tool: Files.requiredTool("napi"),
  inputs: Files.workspace("."),
  arguments: [
    "build",
    "--platform",
    "--release",
    "--esm",
    "--no-const-enum",
    "--",
    "--locked",
    "--message-format=json-render-diagnostics",
  ],
  result: "Directory",
  targets: [],
});
export const cargoManifest = Files.source("Cargo.toml");
export const declarations = Files.source("src/native.d.ts");
export const loader = Files.source("src/native.js");
export const nativeSource = Files.source("src/native.rs");
export const packageManifest = Files.source("package.json");
export const wrapper = Files.source("src/index.ts");
