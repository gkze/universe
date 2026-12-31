/**
 * Resolve a named declaration from a confined project snapshot. Hash exactly
 * the bytes interpreted by Interpret, including package aliases and helpers.
 * The evidence describes declaration loading only. It never authorizes reuse.
 */
import { Effect, FileSystem, Path, Schema } from "effect";
import type { InvalidManifest, Names } from "#Interpret";
import { interpret, invalid } from "#Interpret";
import { parse, version } from "acorn";
import { AtomicFile } from "effected/files/AtomicFile";
import { Bootstrap } from "#Bootstrap";
import { Declaration } from "#Declaration";
import type { Kind } from "#Declaration";

const maxBytes = 131_072;
const maxModules = 32;
const maxDepth = 12;
const maxEntries = 4096;
const budget = () => {
  let remaining = maxEntries;
  return (size: number) => {
    remaining -= size;
    return remaining >= 0;
  };
};
const moduleName = /^\.\/src\/[a-zA-Z0-9_-]+\.ts$/u;
const alias = /^#[a-zA-Z0-9_-]+$/u;
const nestedPackage = "src/package.json";
const mapping = Schema.Struct({ imports: Schema.Record(Schema.String, Schema.String) });
const imports = Schema.decodeEffect(Schema.fromJsonString(mapping));
const digest = (bytes: string | Uint8Array) => Bun.SHA256.hash(bytes, "hex");

const resolveAlias = (map: Readonly<Record<string, string>>, name: string) => {
  const path = Object.hasOwn(map, name) ? map[name] : map["#*"]?.replace("*", name.slice(1));
  return alias.test(name) && path !== undefined && moduleName.test(path)
    ? path.slice("./".length)
    : undefined;
};

const decode = (bytes: Uint8Array) =>
  Effect.try({
    try: () => new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    catch: () => invalid("Invalid UTF-8 in declaration"),
  });

// Each pass gets the same byte budget. Never open an unchecked parent
// or hash a truncated prefix as a complete observation.
const boundedRead = (root: string, path: Path.Path) => {
  let remaining = maxBytes;
  return (file: string) =>
    AtomicFile.readBytes(path.join(root, file), { maxBytes: remaining, confineTo: root }).pipe(
      Effect.flatMap(({ bytes, truncated }) => {
        if (truncated) {
          return Effect.fail(invalid("Project declaration byte budget exceeded"));
        }
        remaining -= bytes.length;
        return Effect.succeed(bytes);
      }),
    );
};

const snapshot = Effect.fn(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.realPath(directory);
  const files = new Map<string, string>();
  const capture = boundedRead(root, path);
  const read = (file: string) =>
    capture(file).pipe(
      Effect.flatMap((bytes) => {
        files.set(file, digest(bytes));
        return decode(bytes);
      }),
    );
  const checkScope = AtomicFile.readBytes(path.join(root, nestedPackage), {
    maxBytes: 0,
    confineTo: root,
  }).pipe(
    Effect.catchIf(
      (error) => error._tag === "AtomicFileBytesError" && error.cause.reason._tag === "NotFound",
      () => Effect.void,
    ),
    Effect.flatMap((nested) =>
      nested === undefined ? Effect.void : Effect.fail(invalid("Ambiguous project import scope")),
    ),
  );
  const config = yield* Effect.cached(
    Effect.gen(function* () {
      yield* checkScope;
      const data = yield* imports(yield* read("package.json"));
      if (Object.keys(data.imports).some((key) => key.includes("*") && key !== "#*")) {
        return yield* invalid("Ambiguous project import scope");
      }
      return data;
    }),
  );
  // Recheck the exact observations after discovery, including the missing
  // nested config. A changed helper invalidates even an equal selected value.
  const verify = Effect.gen(function* () {
    if (files.has("package.json")) {
      yield* checkScope;
    }
    const reread = boundedRead(root, path);
    for (const [file, expected] of files) {
      if (digest(yield* reread(file)) !== expected) {
        yield* invalid("Project changed during declaration loading");
      }
    }
  });
  return { root, files, modules: new Map<string, Names>(), read, config, verify, charge: budget() };
});
type Snapshot = Effect.Success<ReturnType<typeof snapshot>>;
type Services = Effect.Services<ReturnType<Snapshot["read"]>>;

const syntax = (source: string, file: string) =>
  Effect.try({
    try: () => parse(source, { ecmaVersion: 2022, sourceType: "module" }),
    catch: () => invalid(`Cannot parse ${file} as a declarative module`),
  });

// Reject unusable generated helpers before publication. Their importing
// project still shares a single budget across all modules at load time.
export const checkHelper = Effect.fn("Isomer.checkHelper")(function* (source: string) {
  if (new TextEncoder().encode(source).length > maxBytes) {
    return yield* invalid("Project declaration byte budget exceeded");
  }
  const program = yield* syntax(source, "generated helper");
  return yield* interpret(program, budget(), () =>
    Effect.fail(invalid("Unexpected helper import")),
  );
});

const provider = (state: Snapshot, specifier: string) =>
  Effect.gen(function* () {
    const config = yield* state.config.pipe(
      Effect.mapError(() => invalid("Invalid project imports")),
    );
    const file = resolveAlias(config.imports, specifier);
    if (file === undefined) {
      return yield* invalid(`Unsupported project import ${specifier}`);
    }
    return file;
  });

const moduleSyntax = (state: Snapshot, file: string) =>
  state.read(file).pipe(
    Effect.mapError(() => invalid(`Cannot read ${file}`)),
    Effect.flatMap((source) => syntax(source, file)),
  );

const load = (
  state: Snapshot,
  file: string,
  depth = 0,
): Effect.Effect<Names, InvalidManifest, Services> =>
  Effect.gen(function* () {
    const saved = state.modules.get(file);
    if (saved) {
      return saved;
    }
    if (state.files.has(file) || depth >= maxDepth || state.files.size >= maxModules) {
      return yield* invalid(`Cyclic or oversized project import at ${file}`);
    }
    const program = yield* moduleSyntax(state, file);
    const names = yield* interpret(program, state.charge, (specifier) =>
      provider(state, specifier).pipe(Effect.flatMap((child) => load(state, child, depth + 1))),
    );
    state.modules.set(file, names);
    return names;
  });

const selected = (value: unknown): value is Declaration<Kind> | Bootstrap =>
  value instanceof Declaration || value instanceof Bootstrap;

// Fixed provider imports resolve to the installed implementation. Account for
// its policy independently of the caller's checkout path or project aliases.
const semantics = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const modules = [
    "Manifest.ts",
    "Interpret.ts",
    "Construct.ts",
    "Goals.ts",
    "Bootstrap.ts",
    "Declaration.ts",
    "../package.json",
  ];
  const sources = yield* Effect.forEach(modules, (file) =>
    fs.readFile(`${import.meta.dir}/${file}`).pipe(Effect.map((bytes) => digest(bytes))),
  );
  return {
    language: 2,
    parser: version,
    runtime: Bun.revision,
    implementation: digest(JSON.stringify(sources)),
  };
});

export const manifest = Effect.fn("Isomer.manifest")(function* (directory: string, name: string) {
  const state = yield* snapshot(directory);
  const names = yield* load(state, "Isomer.ts");
  const value = names.get(name);
  if (!selected(value)) {
    return yield* invalid("Missing or invalid named goal");
  }
  const evidence = {
    name,
    files: Object.fromEntries(state.files),
    absent: state.files.has("package.json") ? [nestedPackage] : [],
    semantics: yield* semantics,
  };
  yield* state.verify;
  return { root: state.root, value, evidence, digest: digest(JSON.stringify(evidence)) };
});
