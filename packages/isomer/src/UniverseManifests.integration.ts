/**
 * Load every project manifest in the repository through the confined Isomer
 * manifest reader. Each named goal must compile with the native planner to a
 * deterministic proposal and digest.
 */
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path } from "effect";
import { Bootstrap } from "#Bootstrap";
import type { ExportNamedDeclaration } from "acorn";
import type { Kind } from "#Declaration";
import { evaluate } from "#Client";
import { expect } from "bun:test";
import { manifest } from "#Manifest";
import { parse } from "acorn";
import { plan } from "#Requests";

const mac = { execution: "MacOSARM64", target: "MacOSARM64" } as const;
const last = -1;
const sha256 = /^[a-f0-9]{64}$/u;

type Goal = Kind | "build" | "bindings";
type Project = {
  readonly unit: string;
  readonly goals: Readonly<Record<string, Goal>>;
};

const bloodPackageGoals = { check: "Directory", manifest: "File", sources: "Directory" } as const;
const tsTestPackageGoals = {
  packageManifest: "File",
  sources: "Directory",
  test: "Directory",
} as const;
const cargoExtensionGoals = {
  cargoManifest: "File",
  extension: "Directory",
  sources: "Directory",
} as const;

const projects: readonly Project[] = [
  { unit: "isomer", goals: { build: "build", bindings: "bindings" } },
  {
    unit: "meerkat",
    goals: {
      appBundleInputs: "Directory",
      appExecutable: "Executable",
      cli: "Executable",
      daemonExecutable: "Executable",
      kitLibrary: "Directory",
      license: "File",
      manifestMetadata: "Directory",
      networkFilterExtension: "Executable",
      networkFilterInputs: "Directory",
      networkFilterTests: "Directory",
      runtimeBindings: "Directory",
      runtimeInputs: "Directory",
      runtimeLibrary: "Directory",
    },
  },
  {
    unit: "oxlint-effect",
    goals: {
      addon: "Directory",
      cargoManifest: "File",
      declarations: "File",
      loader: "File",
      nativeSource: "File",
      packageManifest: "File",
      wrapper: "File",
    },
  },
  {
    unit: "macos-tcc",
    goals: {
      cli: "Executable",
      manifest: "File",
      policySchema: "File",
      resolved: "File",
      sources: "Directory",
    },
  },
  {
    unit: "openapi-blood",
    goals: {
      compiler: "File",
      generator: "Executable",
      manifest: "File",
      packageJson: "File",
      sources: "Directory",
    },
  },
  {
    unit: "antfly",
    goals: {
      contractTest: "File",
      manifest: "File",
      modules: "Directory",
      packageJson: "File",
    },
  },
  {
    unit: "blood-effect",
    goals: {
      cargoManifest: "File",
      emitter: "Executable",
      packageManifest: "File",
      sources: "Directory",
    },
  },
  {
    unit: "openpgp-card",
    goals: { cargoManifest: "File", crate: "Executable", sources: "Directory" },
  },
  {
    unit: "sequoia-secure-enclave",
    goals: {
      cargoManifest: "File",
      library: "Directory",
      sources: "Directory",
      swiftManifest: "File",
    },
  },
  { unit: "sequoia-keystore", goals: { cargoManifest: "File", keystore: "Directory" } },
  { unit: "zed-blood", goals: cargoExtensionGoals },
  { unit: "zed-efm", goals: cargoExtensionGoals },
  {
    unit: "build-volume",
    goals: {
      cli: "Executable",
      packageManifest: "File",
      sources: "Directory",
      swiftManifest: "File",
    },
  },
  { unit: "autobrain", goals: bloodPackageGoals },
  { unit: "blood-source", goals: bloodPackageGoals },
  { unit: "chunk", goals: bloodPackageGoals },
  { unit: "http-serialization", goals: bloodPackageGoals },
  { unit: "json-pointer", goals: bloodPackageGoals },
  { unit: "json-schema", goals: bloodPackageGoals },
  { unit: "mcp", goals: bloodPackageGoals },
  { unit: "openapi", goals: bloodPackageGoals },
  { unit: "schema-types", goals: bloodPackageGoals },
  {
    unit: "oxlint-plugin-universe",
    goals: { packageManifest: "File", plugin: "Directory", sources: "Directory" },
  },
  {
    unit: "repository-policy",
    goals: { packageManifest: "File", policy: "Directory", sources: "Directory" },
  },
  { unit: "rex", goals: tsTestPackageGoals },
  {
    unit: "skills",
    goals: { files: "Directory", packageManifest: "File", scripts: "Directory" },
  },
  { unit: "xdg", goals: tsTestPackageGoals },
];

// Every package directory either declares an Isomer manifest (`projects`
// above) or is listed here with its reason. Configuration-only packages own
// dotfiles, tools, and fonts; the remaining tool/library packages are not yet
// covered by Isomer integration. Keep this list explicit so a new package
// forces a decision about whether it earns a manifest.
const nonIsomer = [
  // Configuration and dotfile packages.
  "appearance",
  "cli-tools",
  "coding-agents",
  "display-notify",
  "git",
  "gnu-userland",
  "macos-desktop",
  "mise-apple-sdk",
  "mise-sparkle",
  "mise-zed",
  "mise-zeron",
  "mise-zoom",
  "neovim",
  "runtimes",
  "secrets",
  "shell",
  "ssh",
  "unix-userland",
  "zed",
  "zeron",
  // Tool and library packages without a manifest yet.
  "hyperjump-effect",
  "schema-codegen",
  "starship",
  "tsrs-effect",
  "xcode",
] as const;

type PlanResult = {
  readonly proposal: { readonly expected: string };
  readonly steps: readonly { readonly kind: string }[];
};

const fingerprint = (value: unknown) => Bun.SHA256.hash(JSON.stringify(value), "hex");

const declarationNames = (
  declaration: NonNullable<ExportNamedDeclaration["declaration"]>,
): readonly string[] => {
  if (declaration.type === "VariableDeclaration")
    return declaration.declarations.flatMap((declarator) =>
      declarator.id.type === "Identifier" ? [declarator.id.name] : [],
    );

  return declaration.type === "FunctionDeclaration" ? [declaration.id.name] : [];
};

const namesOf = (node: ExportNamedDeclaration): readonly string[] => {
  const declared = node.declaration ? declarationNames(node.declaration) : [];
  const specified = node.specifiers.flatMap((specifier) =>
    specifier.exported.type === "Identifier" ? [specifier.exported.name] : [],
  );
  return [...declared, ...specified];
};

const exportedNames = (source: string): readonly string[] => {
  const program = parse(source, { ecmaVersion: 2022, sourceType: "module" });
  return program.body
    .flatMap((node) => (node.type === "ExportNamedDeclaration" ? namesOf(node) : []))
    .toSorted();
};

const load = Effect.fn("UniverseManifests.load")(function* (root: string, name: string) {
  const selection = yield* manifest(root, name);
  const repeated = yield* manifest(root, name);
  expect(selection.digest).toMatch(sha256);
  expect(repeated.digest).toBe(selection.digest);
  expect(repeated.evidence).toEqual(selection.evidence);
  expect(selection.evidence.name).toBe(name);
  expect(selection.evidence.files["Isomer.ts"]).toMatch(sha256);
  return selection;
});

const verify = (first: PlanResult, second: PlanResult, expected: Kind) => {
  expect(first.proposal.expected).toBe(expected);
  expect(first.steps.at(last)?.kind).toBe(expected);
  expect(fingerprint(second)).toBe(fingerprint(first));
  expect(fingerprint(first)).toMatch(sha256);
};

const check = Effect.fn("UniverseManifests.check")(function* (
  root: string,
  name: string,
  expected: Goal,
) {
  const selection = yield* load(root, name);
  if (selection.value instanceof Bootstrap) {
    expect(expected).toBe(selection.value.target);
    return;
  }
  expect(expected).toBe(selection.value.kind);
  const goal = plan(selection.value, mac);
  const first = yield* evaluate(goal);
  const second = yield* evaluate(goal);
  verify(first, second, selection.value.kind);
});

const discover = Effect.fn("UniverseManifests.discover")(function* (packages: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const units = yield* fs.readDirectory(packages);
  const expected = [...projects.map(({ unit }) => unit), ...nonIsomer];
  expect(units.toSorted()).toEqual(expected.toSorted());
  const exempt = yield* Effect.filter(nonIsomer, (unit) =>
    fs.exists(path.join(packages, unit, "Isomer.ts")),
  );
  expect(exempt).toEqual([]);
});

const checkProject = (packages: string) =>
  Effect.fn("UniverseManifests.checkProject")(function* ({ unit, goals }: Project) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = path.join(packages, unit);
    const source = yield* fs.readFileString(path.join(directory, "Isomer.ts"));
    expect(exportedNames(source)).toEqual(Object.keys(goals).toSorted());
    for (const [name, expected] of Object.entries(goals)) yield* check(directory, name, expected);
  });

const manifestConcurrency = 8;

Testing.effect("every repository project manifest loads and plans deterministically", () =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const packages = path.resolve(import.meta.dir, "../..");
    yield* discover(packages);
    yield* Effect.forEach(projects, checkProject(packages), { concurrency: manifestConcurrency });
  }),
);
