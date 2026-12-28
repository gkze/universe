/**
 * Bundles the workspace's `effect` package into Meerkat's embedded runtime
 * module (`Sources/meerkat-runtime/js/effect.js`) and self-contained ambient
 * TypeScript declarations (`Sources/meerkat-rules/effect.d.ts`).
 */
import { Console, Data, Effect, FileSystem, Path, Schema } from "effect";
import { AtomicFile } from "effected/files/AtomicFile";
import { Run } from "effected/commands/Run";
import { packageRoot } from "#Build";
import { runtimeManifest } from "#RuntimeInputs";

export class EffectBundleError extends Data.TaggedError("EffectBundleError")<{
  readonly message: string;
}> {}

const PackageJsonSchema = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.Literal("effect"),
    version: Schema.NonEmptyString,
  }),
);

const EXT_RE = /\.(?:d\.ts|ts|js|mjs|cjs)$/u;
const SOURCE_MAP_RE = /\/\/# sourceMappingURL=.*$/gmu;
const DECLARE_TOP_RE = /^(?<prefix>(?:export\s+)?)declare\s+/gmu;
const DECLARE_INDENT_RE = /^(?<prefix>\s+(?:export\s+)?)declare\s+/gmu;
const IMPORT_EXPORT_RE =
  /(?<prefix>(?:^(?![ \t]*\*)[^\n]*?\bfrom\s+|\bimport\s*\())(?<quote>["'])(?<spec>\.[^"']+|effect\/[^"']+)\k<quote>/gmu;

type WalkState = {
  readonly visited: Map<string, string>;
  readonly queue: string[];
};

const resolveRelative = (fromId: string, spec: string): string => {
  const parts = fromId.split("/");
  parts.pop();
  for (const seg of spec.split("/")) {
    if (seg === "..") {
      parts.pop();
    } else if (seg !== "" && seg !== ".") {
      parts.push(seg);
    }
  }
  return parts.join("/").replace(EXT_RE, "");
};

const moduleName = (id: string): string => (id === "index" ? "effect" : `meerkat:__effect/${id}`);

const stripAmbientDeclare = (text: string): string =>
  text.replaceAll(DECLARE_TOP_RE, "$<prefix>").replaceAll(DECLARE_INDENT_RE, "$<prefix>");

const resolveTarget = (fromId: string, spec: string): string | undefined => {
  if (spec.startsWith(".")) {
    return resolveRelative(fromId, spec);
  }
  if (spec.startsWith("effect/")) {
    return spec.slice("effect/".length).replace(EXT_RE, "");
  }
  return undefined;
};

const replaceMatch = (id: string, match: RegExpExecArray, state: WalkState): string | undefined => {
  const { prefix, quote, spec } = match.groups ?? {};
  const target = spec === undefined ? undefined : resolveTarget(id, spec);
  if (target === undefined || prefix === undefined || quote === undefined) {
    return undefined;
  }
  if (!state.visited.has(target)) {
    state.queue.push(target);
  }
  return `${prefix}${quote}${moduleName(target)}${quote}`;
};

const rewriteModule = (id: string, raw: string, state: WalkState): string => {
  const cleaned = stripAmbientDeclare(raw.replaceAll(SOURCE_MAP_RE, ""));
  let result = "";
  let lastIndex = 0;
  for (const match of cleaned.matchAll(IMPORT_EXPORT_RE)) {
    const replacement = replaceMatch(id, match, state);
    if (replacement !== undefined) {
      result += cleaned.slice(lastIndex, match.index) + replacement;
      lastIndex = match.index + match[0].length;
    }
  }
  return result + cleaned.slice(lastIndex);
};

const readDtsFile = Effect.fn("meerkat.readEffectDtsFile")(function* (distDir: string, id: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directPath = path.join(distDir, `${id}.d.ts`);
  if (yield* fs.exists(directPath)) {
    return yield* fs.readFileString(directPath);
  }
  const indexPath = path.join(distDir, id, "index.d.ts");
  if (yield* fs.exists(indexPath)) {
    return yield* fs.readFileString(indexPath);
  }
  return yield* new EffectBundleError({
    message: `Missing declaration file for effect module "${id}" under ${distDir}`,
  });
});

const renderAmbientFile = (version: string, visited: ReadonlyMap<string, string>): string => {
  const chunks: string[] = [
    `// Generated from effect@${version} by \`universe meerkat bundle-effect\`. Do not edit.`,
    "",
  ];
  for (const [id, text] of visited) {
    chunks.push(`declare module "${moduleName(id)}" {`, text.replaceAll(/[ \t]+$/gmu, ""), "}", "");
  }
  return chunks.join("\n");
};

const generateDeclarations = Effect.fn("meerkat.generateEffectDeclarations")(function* (
  effectDir: string,
  version: string,
) {
  const path = yield* Path.Path;
  const distDir = path.join(effectDir, "dist");
  const state: WalkState = { visited: new Map(), queue: ["index"] };

  while (state.queue.length > 0) {
    const id = state.queue.shift();
    if (id !== undefined && !state.visited.has(id)) {
      const raw = yield* readDtsFile(distDir, id);
      state.visited.set(id, rewriteModule(id, raw, state));
    }
  }

  return { count: state.visited.size, content: renderAmbientFile(version, state.visited) };
});

const dependency = Effect.fn("meerkat.effectDependency")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const project = yield* Schema.decodeEffect(runtimeManifest)(
    yield* fs.readFileString(path.join(root, "package.json")),
  );
  const resolved = yield* Effect.tryPromise({
    try: Bun.resolve.bind(Bun, "effect/package.json", root),
    catch: () => new EffectBundleError({ message: `No installed Effect package under ${root}` }),
  });
  const { version } = yield* Schema.decodeEffect(PackageJsonSchema)(
    yield* fs.readFileString(resolved),
  );
  if (project.dependencies.effect !== version) {
    yield* new EffectBundleError({
      message: `Expected effect@${project.dependencies.effect}, resolved effect@${version}`,
    });
  }
  return { effectDir: path.dirname(resolved), version };
});

const buildRuntimeModule = Effect.fn("meerkat.buildEffectRuntimeModule")(function* (
  effectDir: string,
  outJs: string,
  version: string,
) {
  const path = yield* Path.Path;
  const entryJs = path.join(effectDir, "dist", "index.js");
  yield* Console.log(`==> Bundling effect@${version} runtime module -> ${outJs}`);
  yield* Run.terminal([
    "bun",
    "build",
    "--target=browser",
    "--format=esm",
    "--minify",
    entryJs,
    `--outfile=${outJs}`,
  ]);
});

// Cargo watches the runtime files. Preserve their timestamps when the
// generator produced identical bytes.
const publish = Effect.fn("meerkat.publishEffect")(function* (
  file: string,
  content: string,
  { root, check }: { readonly root: string; readonly check: boolean },
) {
  const fs = yield* FileSystem.FileSystem;
  if ((yield* fs.exists(file)) && (yield* fs.readFileString(file)) === content) {
    return;
  }
  if (check) {
    yield* new EffectBundleError({
      message: "Stale embedded Effect files. Run universe meerkat bundle-effect.",
    });
  }
  yield* AtomicFile.write(file, content, { confineTo: root });
});

export const embedded = Effect.fn("meerkat.embedded")(function* (root: string, check: boolean) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { effectDir, version } = yield* dependency(root);
  const tmp = path.join(yield* fs.makeTempDirectoryScoped(), "effect.js");
  yield* buildRuntimeModule(effectDir, tmp, version);
  const { content } = yield* generateDeclarations(effectDir, version);
  const js = path.join(root, "Sources", "meerkat-runtime", "js", "effect.js");
  yield* publish(js, yield* fs.readFileString(tmp), { root, check });
  yield* publish(path.join(root, "Sources", "meerkat-rules", "effect.d.ts"), content, {
    root,
    check,
  });
}, Effect.scoped);

export const bundleEffect = Effect.fn("meerkat.bundleEffect")((check: boolean) =>
  packageRoot().pipe(Effect.flatMap((root) => embedded(root, check))),
);
