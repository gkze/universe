import * as Testing from "@universe/effect-bun/Testing";
import { Effect, FileSystem } from "effect";
import {
  decodePackageManifest,
  parseBarrelExports,
  renderFacade,
  rewriteDeclarationSpecifiers,
} from "#surface";
import { describe, expect } from "bun:test";

describe("surface helpers", () => {
  Testing.effect("parseBarrelExports extracts namespaces and named value re-exports", () =>
    Effect.sync(() => {
      const dts = [
        "/** doc */",
        "export { /* c */ pipe, flow, type LazyArg, absurd as never } from './Function.ts';",
        "export * as Effect from './Effect.ts';",
        "export * as Schema from './Schema.ts';",
      ].join("\n");
      expect(parseBarrelExports(dts)).toEqual({
        namespaces: ["Effect", "Schema"],
        values: ["flow", "never", "pipe"],
      });
    }),
  );

  Testing.effect("rewriteDeclarationSpecifiers rewrites relative and self imports to .tg.ts", () =>
    Effect.sync(() => {
      const input = [
        'import type * as Context from "effect/Context";',
        'import type * as SchemaMod from "effect/schema";',
        'import type * as Internal from "./internal/core.js";',
        'export * as Array from "./Array.ts";',
        "//# sourceMappingURL=index.d.ts.map",
      ].join("\n");
      const output = rewriteDeclarationSpecifiers(input, 1, (sub) => sub === "schema");
      expect(output.startsWith("// @ts-nocheck\n")).toBe(true);
      expect(output).toContain('from "../Context.tg.ts"');
      expect(output).toContain('from "../schema/index.tg.ts"');
      expect(output).toContain('from "./internal/core.tg.ts"');
      expect(output).toContain('from "./Array.tg.ts"');
      expect(output).not.toContain("sourceMappingURL");
    }),
  );

  Testing.effect("renderFacade binds every export to its upstream EffectSurface type", () =>
    Effect.sync(() => {
      const facade = renderFacade("4.1.5", { namespaces: ["Effect"], values: ["pipe"] });
      expect(facade).toContain("from `effect@4.1.5`");
      expect(facade).toContain("export const Effect: typeof __surface.Effect = __api.Effect;");
      expect(facade).toContain("export const pipe: typeof __surface.pipe = __api.pipe;");
    }),
  );

  Testing.effect(
    "decodePackageManifest validates effect/package.json against official SchemaStore schema",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const manifestPath = new URL(import.meta.resolve("effect/package.json")).pathname;
        const raw = yield* fs.readFileString(manifestPath);
        const manifest = yield* decodePackageManifest(raw);
        expect(manifest.name).toBe("effect");
        expect(manifest.version.length).toBeGreaterThan(0);

        const invalidName = yield* Effect.flip(
          decodePackageManifest(JSON.stringify({ name: "", version: "1.0.0", exports: {} })),
        );
        expect(invalidName._tag).toBe("SchemaError");

        const invalidDeps = yield* Effect.flip(
          decodePackageManifest(
            JSON.stringify({ name: "pkg", version: "1.0.0", exports: {}, dependencies: "bad" }),
          ),
        );
        expect(invalidDeps._tag).toBe("SchemaError");
      }),
  );
});
