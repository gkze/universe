/**
 * Exercise SwiftPM discovery in a private package. Compare restricted
 * manifests with direct Swift and macOS plans and reject stale handles
 * even if the selected spelling survives a native membership change.
 */
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem } from "effect";
import { Declaration } from "#Declaration";
import { Files } from "#Goals";
import type { Kind } from "#Declaration";
import { MacOS } from "#Application";
import { Swift } from "#Swift";
import { expect } from "bun:test";
import { invalid } from "#Interpret";
import { manifest } from "#Manifest";
import { swiftExecutables } from "#SwiftDiscovery";

const fixture = Effect.gen(function* () {
  const root = yield* Testing.temporaryDirectory;
  const fs = yield* FileSystem.FileSystem;
  const output = `${root}/src/SwiftExecutables.ts`;
  const declare = (target: string) =>
    fs.writeFileString(
      `${root}/Package.swift`,
      `// swift-tools-version: 6.4
import PackageDescription
let package = Package(
    name: "Probe",
    products: [.executable(name: "tool", targets: ["${target}"])],
    targets: [.executableTarget(name: "${target}")]
)
`,
    );
  return {
    fs,
    root,
    output,
    declare,
    generate: swiftExecutables(root, "write"),
    verify: swiftExecutables(root, "check"),
  };
});

const platforms = { execution: "MacOSARM64", target: "MacOSARM64" } as const;

const proposalFor = (artifact: Declaration<Kind>) =>
  Declaration.request({ target: "plan", artifact, platforms }, Number.MAX_SAFE_INTEGER);

const restrictedRequest = Effect.fn(function* (root: string, name: string) {
  const { value } = yield* manifest(root, name);
  if (!(value instanceof Declaration)) {
    return yield* invalid("Expected an artifact declaration");
  }
  const proposal = proposalFor(value);
  if (proposal === undefined) {
    return yield* invalid("Expected a bounded declaration");
  }
  return proposal;
});

Testing.effect(
  "restricted handles retain distinct Swift selectors and compose into a macOS app",
  () =>
    Effect.gen(function* () {
      const { fs, root, declare, generate } = yield* fixture;
      yield* declare("tool");
      yield* generate;
      yield* fs.writeFileString(
        `${root}/package.json`,
        JSON.stringify({ imports: { "#*": "./src/*.ts" } }),
      );
      yield* fs.writeFileString(
        `${root}/Isomer.ts`,
        `import { Files, invoke } from "@universe/isomer";
import { products, targets } from "#SwiftExecutables";
export const product = products.tool;
export const target = targets.tool;
export const app = invoke({
  tool: Files.requiredTool("bundle"),
  inputs: Files.tree({
    executable: products.tool,
    resources: Files.tree({ LICENSE: Files.source("LICENSE") }),
  }),
  arguments: ["executable", "resources"],
  result: "Directory",
  targets: ["MacOSARM64"],
});`,
      );
      const product = Swift.executable({ package: ".", kind: "Product", name: "tool" });
      const target = Swift.executable({ package: ".", kind: "Target", name: "tool" });
      const app = yield* MacOS.application({
        bundler: Files.requiredTool("bundle"),
        executable: product,
        resources: Files.tree({ LICENSE: Files.source("LICENSE") }),
      });
      for (const [name, direct] of Object.entries({ product, target, app })) {
        expect(proposalFor(direct)).toEqual(yield* restrictedRequest(root, name));
      }
    }),
);

Testing.effect("generation is deterministic and check refuses changed native selections", () =>
  Effect.gen(function* () {
    const { fs, output, declare, generate, verify } = yield* fixture;
    yield* declare("First");
    yield* generate;
    const first = yield* fs.readFileString(output);
    yield* verify;
    yield* declare("Second");
    expect(yield* Effect.flip(verify)).toMatchObject({ _tag: "InvalidProjection" });
    expect(yield* fs.readFileString(output)).toBe(first);
    yield* Effect.all([generate, verify], { concurrency: 1 });
    expect(yield* fs.readFileString(output)).not.toBe(first);
  }),
);

Testing.effect("generation leaves a handwritten file intact", () =>
  Effect.gen(function* () {
    const { fs, root, output, declare, generate } = yield* fixture;
    yield* declare("Probe");
    yield* fs.makeDirectory(`${root}/src`);
    yield* fs.writeFileString(output, "// Project owned");
    expect(yield* Effect.flip(generate)).toMatchObject({ _tag: "InvalidProjection" });
    expect(yield* fs.readFileString(output)).toBe("// Project owned");
  }),
);

Testing.effect("a linked output cannot satisfy verification", () =>
  Effect.gen(function* () {
    const { fs, output, declare, generate, verify } = yield* fixture;
    const other = `${yield* Testing.temporaryDirectory}/SwiftExecutables.ts`;
    yield* declare("Probe");
    yield* generate;
    yield* fs.rename(output, other);
    yield* fs.symlink(other, output);
    yield* Effect.flip(verify);
  }),
);

Testing.effect("a linked source directory cannot redirect generation", () =>
  Effect.gen(function* () {
    const { fs, root, declare, generate } = yield* fixture;
    const outside = yield* Testing.temporaryDirectory;
    const other = `${outside}/SwiftExecutables.ts`;
    yield* fs.symlink(outside, `${root}/src`);
    yield* declare("Changed");
    yield* Effect.flip(generate);
    expect(yield* fs.exists(other)).toBe(false);
  }),
);

Testing.effect("discovery refuses to inherit a parent package", () =>
  Effect.gen(function* () {
    const { fs, root, declare } = yield* fixture;
    yield* declare("Parent");
    const child = `${root}/Child`;
    yield* fs.makeDirectory(child);
    const request = swiftExecutables(child, "write");
    yield* Effect.flip(request);
    expect(yield* fs.exists(`${child}/src`)).toBe(false);
  }),
);

Testing.effect("oversized handles cannot replace a usable projection", () =>
  Effect.gen(function* () {
    const { fs, output, declare, generate } = yield* fixture;
    yield* declare("Small");
    yield* generate;
    const before = yield* fs.readFileString(output);
    const nameBytes = 66_000;
    yield* declare("S".repeat(nameBytes));
    expect(yield* Effect.flip(generate)).toMatchObject({ _tag: "InvalidManifest" });
    expect(yield* fs.readFileString(output)).toBe(before);
  }),
);
