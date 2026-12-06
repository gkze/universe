/**
 * Pure discovery and code-generation helpers for mirroring an installed
 * `effect` package's machine-readable public API surface (`package.json`
 * `"exports"` + `dist/index.d.ts` + `dist/**\/*.d.ts`) into Tangram modules.
 */
import * as JsonSchema from "@universe/effect-bun/JsonSchema";
import { Array, Effect, FileSystem, Path, Schema } from "effect";

/** Subset of `effect/package.json` projected after official SchemaStore validation. */
const PackageManifestSchema = Schema.Struct({
  name: Schema.String,
  version: Schema.String,
  exports: Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Null])),
});

/** Load SchemaStore's official `package.json` Draft-07 schema from mise. */
const loadOfficialPackageSchema = JsonSchema.fromMiseTool(
  "http:schemastore-package-json",
  "package.json",
);

/**
 * Decode a `package.json` string by validating it against SchemaStore's
 * official `package.json` schema and projecting the fields `@universe/tangram`
 * consumes (`name`, `version`, `exports`).
 */
export const decodePackageManifest = Effect.fn("tangram.decodePackageManifest")(function* (
  raw: string,
) {
  const official = yield* loadOfficialPackageSchema;
  const manifestSchema = Schema.fromJsonString(
    official.pipe(Schema.decodeTo(PackageManifestSchema)),
  );
  return yield* Schema.decodeUnknownEffect(manifestSchema)(raw);
});

const namespaceExportPattern = /^export \* as (?<name>[A-Za-z_$][\w$]*) from/gmu;
const namedExportBlockPattern = /^export\s*\{(?<body>[^}]+)\}\s*from/gmu;
const relativeSpecifierPattern =
  /(?<prefix>from\s+["']|import\(["'])(?<target>\.\.?\/[^"']+?)\.(?:js|ts)(?<suffix>["']\)?)/gu;
const selfSpecifierPattern =
  /(?<prefix>from\s+["']|import\(["'])effect(?<sub>\/[^"']*)?(?<suffix>["']\)?)/gu;
const sourceMapPattern = /^\/\/# sourceMappingURL=.*$/gmu;
const blockCommentPattern = /\/\*[\s\S]*?\*\//gu;
const identifierPattern = /^[A-Za-z_$][\w$]*$/u;
const leadingSlashesPattern = /^\/+/u;
const aliasSplitPattern = /\s+as\s+/u;

const extractNamedSpecifiers = (body: string): readonly string[] => {
  const results: string[] = [];
  for (const rawItem of body.split(",")) {
    const cleaned = rawItem.trim();
    if (cleaned.length > 0 && !cleaned.startsWith("type ")) {
      const exported = Array.last(cleaned.split(aliasSplitPattern));
      if (exported._tag === "Some" && identifierPattern.test(exported.value)) {
        results.push(exported.value);
      }
    }
  }
  return results;
};

/** Discovered top-level public API surface of `effect/dist/index.d.ts`. */
export type BarrelSurface = {
  readonly namespaces: readonly string[];
  readonly values: readonly string[];
};

/**
 * Parse `effect/dist/index.d.ts` to extract every top-level public export name
 * (both `export * as Module` namespaces and `export { fn, ... }` re-exports).
 * @param indexDts - Contents of `effect/dist/index.d.ts`.
 * @returns Sorted, deduplicated namespace and value export lists.
 */
export const parseBarrelExports = (indexDts: string): BarrelSurface => {
  const stripped = indexDts.replaceAll(blockCommentPattern, "");
  const namespaces = [
    ...new Set(
      [...stripped.matchAll(namespaceExportPattern)].flatMap((match) =>
        match.groups?.["name"] === undefined ? [] : [match.groups["name"]],
      ),
    ),
  ].toSorted();
  const values = [
    ...new Set(
      [...stripped.matchAll(namedExportBlockPattern)].flatMap((match) =>
        match.groups?.["body"] === undefined ? [] : extractNamedSpecifiers(match.groups["body"]),
      ),
    ),
  ].toSorted();
  return { namespaces, values };
};

/**
 * Rewrite a `.d.ts` file from `effect/dist/` into a Tangram-checkable `.tg.ts`
 * declaration module by converting relative `.js`/`.ts` and `"effect/*"`
 * specifiers to `.tg.ts` paths and stripping source-map comments.
 * @param source - Original `.d.ts` text.
 * @param depth - Directory nesting depth relative to `effect/dist/`.
 * @param isDirectory - Predicate reporting whether a subpath under `effect/dist/` is a directory.
 * @returns Rewritten `.tg.ts` source prefixed with `// @ts-nocheck`.
 */
export const rewriteDeclarationSpecifiers = (
  source: string,
  depth: number,
  isDirectory: (subpath: string) => boolean,
): string => {
  const toRoot = depth === 0 ? "./" : "../".repeat(depth);
  const withRelative = source.replaceAll(
    relativeSpecifierPattern,
    "$<prefix>$<target>.tg.ts$<suffix>",
  );
  const withSelf = withRelative.replaceAll(selfSpecifierPattern, (...args: readonly unknown[]) => {
    const [full, rawPrefix, rawSub, rawSuffix] = args;
    if (
      typeof full !== "string" ||
      typeof rawPrefix !== "string" ||
      typeof rawSuffix !== "string"
    ) {
      return "";
    }
    const sub = (typeof rawSub === "string" ? rawSub : "").replace(leadingSlashesPattern, "");
    if (sub.length === 0) {
      return `${rawPrefix}${toRoot}index.tg.ts${rawSuffix}`;
    }
    const target = isDirectory(sub) ? `${sub}/index.tg.ts` : `${sub}.tg.ts`;
    return `${rawPrefix}${toRoot}${target}${rawSuffix}`;
  });
  const cleaned = withSelf.replaceAll(sourceMapPattern, "").trimEnd();
  return `// @ts-nocheck\n${cleaned}\n`;
};

/**
 * Render the generated `src/generated/effect.tg.ts` facade binding every
 * discovered top-level export from `./effect.tg.js` to its exact upstream value
 * and namespace types in `./types/index.tg.ts`.
 * @param version - Installed `effect` version string.
 * @param surface - Discovered namespace and value exports from `index.d.ts`.
 * @returns Generated TypeScript source for `effect.tg.ts`.
 */
export const renderFacade = (version: string, surface: BarrelSurface): string => {
  const header = [
    `// Generated by \`mise run tangram:build\` from \`effect@${version}\`.`,
    "// Do not edit by hand; types mirror `node_modules/effect/dist/**/*.d.ts`.",
    'import * as __bundle from "./effect.tg.js";',
    'import type * as __surface from "./types/index.tg.ts";',
    "",
    "const __api = __bundle as unknown as typeof __surface;",
    "",
  ];
  const exportLines = [...surface.namespaces, ...surface.values].map(
    (name) => `export const ${name}: typeof __surface.${name} = __api.${name};`,
  );
  return `${[...header, ...exportLines].join("\n")}\n`;
};

const toolsStubText = [
  "// Auto-generated stub by scripts/build-runtime.ts (overwritten by scripts/build-tools.ts).",
  'import type { CheckTools, LuaUnitTools } from "../graph.tg.ts";',
  "",
  "export const defaultCheckTools: CheckTools = {};",
  "export const defaultLuaUnitTools: LuaUnitTools | undefined = undefined;",
  "",
].join("\n");

/** Ensure `src/generated/tools.tg.ts` exists on fresh checkouts. */
export const ensureToolsStub = Effect.fn("tangram.ensureToolsStub")(function* (
  generatedDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const toolsPath = path.join(generatedDir, "tools.tg.ts");
  if (!(yield* fs.exists(toolsPath))) {
    yield* fs.writeFileString(toolsPath, toolsStubText);
  }
});
