/**
 * Declare Meerkat targets for the Isomer planner. Paths start beside this
 * manifest. SwiftPM and Cargo own compilation; Isomer owns the typed goal
 * closure for the network filter, runtime, daemon, kit, and app bundle inputs.
 */
import { Files, invoke } from "@universe/isomer";
import { products, targets } from "#SwiftExecutables";

export const cli = products.meerkat;
export const appExecutable = targets.MeerkatApp;
export const license = Files.source("LICENSE");

// Step 4: SwiftPM selects the isolated network filter profiles.
export const networkFilterExtension = invoke({
  tool: Files.requiredTool("swift"),
  inputs: Files.workspace("."),
  arguments: [
    "build",
    "-Xbuild-tools-swiftc",
    "-DMEERKAT_FILTER_EXTENSION",
    "--product",
    "MeerkatNetworkFilterExtension",
  ],
  result: "Executable",
  targets: ["MacOSARM64"],
});

export const networkFilterTests = invoke({
  tool: Files.requiredTool("swift"),
  inputs: Files.workspace("."),
  arguments: ["test", "-Xbuild-tools-swiftc", "-DMEERKAT_FILTER_TESTS"],
  result: "Directory",
  targets: ["MacOSARM64"],
});

export const networkFilterInputs = Files.tree({
  manifest: Files.source("Package.swift"),
  library: Files.workspace("Sources/MeerkatNetworkFilter"),
  extension: Files.workspace("Sources/MeerkatNetworkFilterExtension"),
  tests: Files.workspace("Tests/MeerkatNetworkFilterTests"),
});

// Step 8: Cargo owns the runtime static library; SwiftPM owns the targets.
export const runtimeLibrary = invoke({
  tool: Files.requiredTool("cargo"),
  inputs: Files.workspace("."),
  arguments: ["build", "--locked", "--release", "--package", "meerkat-runtime", "--lib"],
  result: "Directory",
  targets: ["MacOSARM64"],
});

export const runtimeBindings = invoke({
  tool: Files.requiredTool("swift"),
  inputs: Files.workspace("."),
  arguments: ["build", "--target", "MeerkatRuntimeBindings"],
  result: "Directory",
  targets: ["MacOSARM64"],
});

export const daemonExecutable = targets.meerkatd;

export const kitLibrary = invoke({
  tool: Files.requiredTool("swift"),
  inputs: Files.workspace("."),
  arguments: ["build", "--target", "MeerkatKit"],
  result: "Directory",
  targets: ["MacOSARM64"],
});

export const runtimeInputs = Files.tree({
  cargoManifest: Files.source("Cargo.toml"),
  cargoLock: Files.source("Cargo.lock"),
  runtimeManifest: Files.source("Sources/meerkat-runtime/Cargo.toml"),
  rustSource: Files.source("Sources/meerkat-runtime/src/lib.rs"),
  runtimeHeader: Files.source("Sources/meerkat-runtime/CMeerkatRuntime/include/meerkat_runtime.h"),
  runtimeSource: Files.source("Sources/meerkat-runtime/CMeerkatRuntime/runtime.c"),
  swiftBindings: Files.source(
    "Sources/meerkat-runtime/MeerkatRuntimeBindings/MeerkatRuntimeBindings.swift",
  ),
  embeddedRuntime: Files.source("Sources/meerkat-runtime/js/meerkat.js"),
});

// Step 9: Unsigned app bundle inputs and the locked project manifests.
export const appBundleInputs = Files.tree({
  app: appExecutable,
  cli,
  daemon: targets.meerkatd,
  networkFilter: targets.MeerkatNetworkFilterExtension,
  bundler: targets.bundle,
  icon: Files.workspace("Tools/Bundler/AppIcon.icon"),
  runtimeTypes: Files.source("Sources/meerkat-rules/deno.d.ts"),
  effectTypes: Files.source("Sources/meerkat-rules/effect.d.ts"),
  license,
});

export const manifestMetadata = Files.tree({
  package: Files.source("Package.swift"),
  resolved: Files.source("Package.resolved"),
  cargo: Files.source("Cargo.toml"),
  cargoLock: Files.source("Cargo.lock"),
  packageJson: Files.source("package.json"),
  license: Files.source("LICENSE"),
});
