import { BuildError, toml } from "#Cargo";
import { Effect, Schema } from "effect";

const text = Schema.NonEmptyString;
const napi = Schema.StructWithRest(
  Schema.Struct({ binaryName: text, targets: Schema.NonEmptyArray(text) }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);
const manifest = Schema.fromJsonString(
  Schema.Struct({
    name: text,
    version: Schema.optional(text),
    type: Schema.Literal("module"),
    imports: Schema.Record(text, text),
    exports: Schema.Struct({ ".": text }),
    dependencies: Schema.Struct({ effect: text }),
    devDependencies: Schema.Struct({ oxlint: text }),
    napi,
  }),
);
const cargo = Schema.Struct({
  package: Schema.Struct({ name: text, version: text }),
  dependencies: Schema.Record(text, Schema.Unknown),
});
const pin = Schema.Struct({
  git: text,
  rev: Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}$/u)),
  version: text,
});
const locked = Schema.Struct({
  name: text,
  version: text,
  source: Schema.optional(text),
});
const lock = Schema.Struct({ package: Schema.Array(locked) });

const pinned = Effect.fn("oxlint.pinned")(function* (
  config: typeof manifest.Type,
  crate: typeof cargo.Type,
  records: typeof lock.Type,
) {
  const dependencies = Object.entries(crate.dependencies).filter(([name]) =>
    name.startsWith("oxc_"),
  );
  const pins = yield* Effect.forEach(dependencies, ([name, value]) =>
    Schema.decodeUnknownEffect(pin)(value).pipe(Effect.map((item) => ({ name, ...item }))),
  );
  const linter = pins.find(({ name }) => name === "oxc_linter");
  if (linter === undefined || linter.version !== `=${config.devDependencies.oxlint}`) {
    return yield* new BuildError({ message: "Oxlint and oxc_linter versions must match" });
  }
  const source = `git+${linter.git}?rev=${linter.rev}#${linter.rev}`;
  if (
    !pins.every(
      (item) =>
        item.git === linter.git &&
        item.rev === linter.rev &&
        records.package.some(
          (entry) =>
            item.name === entry.name &&
            item.version === `=${entry.version}` &&
            entry.source === source,
        ),
    )
  ) {
    return yield* new BuildError({ message: "All Oxc crates must share one locked Git revision" });
  }
  return { config, crate: crate.package, revision: linter.rev };
});

export const resolve = Effect.fn("oxlint.resolve")(function* (
  packageJson: string,
  cargoToml: string,
  cargoLock: string,
) {
  const config = yield* Schema.decodeEffect(manifest)(packageJson);
  const crate = yield* Schema.decodeUnknownEffect(cargo)(yield* toml(cargoToml));
  const records = yield* Schema.decodeUnknownEffect(lock)(yield* toml(cargoLock));
  return yield* pinned(config, crate, records);
});
