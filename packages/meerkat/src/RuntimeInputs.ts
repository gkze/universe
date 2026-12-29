/**
 * Meerkat-specific inputs crossing Cargo, generated declarations and
 * SwiftPM. Keep UniFFI outputs separate so a changed Swift binding triggers
 * the interface check without making it a Rust compiler input.
 */
import { Data, Effect, FileSystem, Schema } from "effect";
import { matchesV8, v8 } from "#V8";

export const runtime = "meerkat-runtime";
const digest = (data: string | Uint8Array) =>
  `sha256:${new Bun.CryptoHasher("sha256").update(data).digest("hex")}`;

export class RuntimeInputError extends Data.TaggedError("RuntimeInputError")<{
  readonly message: string;
}> {}

const invalid = (message: string) => new RuntimeInputError({ message });
const text = Schema.NonEmptyString;
const crate = Schema.Struct({ name: text, version: text });
const lock = Schema.Struct({ package: Schema.Array(crate) });
const env = Schema.Struct({ DENO_VERSION: text, DENO_RUNTIME_VERSION: text });
const config = Schema.Struct({ env });
const dependencies = Schema.Struct({ effect: text });
export const runtimeManifest = Schema.fromJsonString(Schema.Struct({ dependencies }));
const moduleName = text.check(Schema.isPattern(/^[A-Za-z_]\w*$/u));
const swift = Schema.Struct({
  module_name: moduleName,
  ffi_module_name: moduleName,
  ffi_module_filename: moduleName,
});
const bindings = Schema.Struct({ swift });
const crates = Schema.Struct({ meerkat_runtime: Schema.Struct({ bindings }) });
const uniffi = Schema.Struct({ crates });
const base = `Sources/${runtime}`;
const generator = `${base}/bindgen`;
const denoTypes = "Sources/meerkat-rules/deno.d.ts";
const effectTypes = "Sources/meerkat-rules/effect.d.ts";
const cargoConfig = ".cargo/config.toml";
const bindgenConfig = `${generator}/uniffi.toml`;
export const runtimeFiles = [
  "Cargo.toml",
  "Cargo.lock",
  cargoConfig,
  "package.json",
  `${base}/Cargo.toml`,
  `${base}/build.rs`,
  denoTypes,
  effectTypes,
  ...["effect", "meerkat", "runtime"].map((name) => `${base}/js/${name}.js`),
  ...["oxfmt", "oxlint"].map((name) => `Sources/meerkat-lint/policy/${name}rc.json`),
];

const read = Effect.fn("meerkat.runtimeInput")(function* (root: string, file: string) {
  const fs = yield* FileSystem.FileSystem;
  const value = yield* fs.readFileString(`${root}/${file}`);
  if (value.length === 0) {
    return yield* invalid(`Empty runtime input ${file}`);
  }
  return value;
});
const parse = (source: string, name: string) =>
  Effect.try({
    try: () => Bun.TOML.parse(source),
    catch: () => invalid(`Invalid TOML in ${name}`),
  });

const one = Effect.fn("meerkat.lockedCrate")(function* (records: typeof lock.Type, name: string) {
  const found = records.package.filter((item) => item.name === name);
  const [item] = found;
  if (found.length !== 1 || item === undefined) {
    return yield* invalid(`Expected exactly one ${name} in Cargo.lock`);
  }
  return item.version;
});

const declarations = Effect.fn("meerkat.runtimeTypes")(function* (
  inputs: ReadonlyMap<string, string>,
  records: typeof lock.Type,
) {
  const settings = yield* Schema.decodeUnknownEffect(config)(
    yield* parse(inputs.get(cargoConfig) ?? "", cargoConfig),
  );
  const { DENO_VERSION, DENO_RUNTIME_VERSION } = settings.env;
  const pkg = yield* Schema.decodeEffect(runtimeManifest)(inputs.get("package.json") ?? "");
  if (
    (yield* one(records, "deno_runtime")) !== DENO_RUNTIME_VERSION ||
    inputs.get(denoTypes)?.startsWith(`// Deno ${DENO_VERSION}'s declarations`) !== true
  ) {
    yield* invalid("Deno declarations, Cargo configuration and runtime lock disagree");
  }
  if (
    inputs.get(effectTypes)?.startsWith(`// Generated from effect@${pkg.dependencies.effect} `) !==
    true
  ) {
    yield* invalid("The embedded Effect declarations disagree with package.json");
  }
});

const versions = Effect.fn("meerkat.runtimeVersions")(function* (
  inputs: ReadonlyMap<string, string>,
) {
  const records = yield* Schema.decodeUnknownEffect(lock)(
    yield* parse(inputs.get("Cargo.lock") ?? "", "Cargo.lock"),
  );
  if (!matchesV8(records)) {
    yield* invalid(`Cargo.lock must contain exactly one v8 at ${v8.version}`);
  }
  yield* declarations(inputs, records);
  if ((yield* one(records, "uniffi")) !== (yield* one(records, "uniffi_bindgen"))) {
    yield* invalid("UniFFI runtime and generator versions differ");
  }
});

export const bindingInputs = Effect.fn("meerkat.bindingInputs")(function* (pkgRoot: string) {
  const source = yield* read(pkgRoot, bindgenConfig);
  const settings = yield* Schema.decodeUnknownEffect(uniffi)(yield* parse(source, bindgenConfig));
  const names = settings.crates.meerkat_runtime.bindings.swift;
  const paths = [
    `${generator}/Cargo.toml`,
    `${generator}/src/main.rs`,
    `${base}/${names.ffi_module_name}/include/${names.ffi_module_filename}.h`,
    `${base}/${names.module_name}/${names.module_name}.swift`,
  ];
  const entries = yield* Effect.forEach(paths, (path) =>
    read(pkgRoot, path).pipe(Effect.map((value) => [path, digest(value)] as const)),
  );
  return Object.fromEntries([...entries, [bindgenConfig, digest(source)] as const]);
});

/** The caller still checks the actual generated bytes with bundleEffect(true)
 * and meerkat-runtime-bindgen --check against the selected static library. */
export const runtimeInputs = Effect.fn("meerkat.runtimeInputs")(function* (pkgRoot: string) {
  const entries = yield* Effect.forEach(runtimeFiles, (path) =>
    read(pkgRoot, path).pipe(Effect.map((value) => [path, value] as const)),
  );
  yield* versions(new Map(entries));
  const inputs = Object.fromEntries(entries.map(([path, value]) => [path, digest(value)]));
  return { inputs, bindings: yield* bindingInputs(pkgRoot), v8 };
});

/** Check the compressed release asset before passing it to RUSTY_V8_ARCHIVE. */
export const verifyV8 = Effect.fn("meerkat.verifyV8")(function* (archive: string) {
  const fs = yield* FileSystem.FileSystem;
  if (digest(yield* fs.readFile(archive)) !== v8.checksum) {
    yield* invalid("V8 archive does not match the pinned release digest");
  }
});
