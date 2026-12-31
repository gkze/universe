/**
 * Decode Cargo manifests for pin checks and the compiler events forwarded
 * by napi-rs. The host reports freshness only for this package's addon.
 */
import { Data, Effect, Schema } from "effect";

export class BuildError extends Data.TaggedError("OxlintBuildError")<{
  readonly message: string;
}> {}

export const toml = (contents: string): Effect.Effect<unknown, BuildError> =>
  Effect.try({
    try: () => Bun.TOML.parse(contents),
    catch: () => new BuildError({ message: "Invalid Cargo manifest or lockfile" }),
  });

const artifact = Schema.Struct({
  reason: Schema.Literal("compiler-artifact"),
  manifest_path: Schema.String,
  target: Schema.Struct({
    name: Schema.String,
    kind: Schema.Array(Schema.String),
    src_path: Schema.String,
  }),
  filenames: Schema.Array(Schema.String),
  fresh: Schema.Boolean,
});
const finished = Schema.Struct({
  reason: Schema.Literal("build-finished"),
  success: Schema.Literal(true),
});
const script = Schema.Struct({ reason: Schema.Literal("build-script-executed") });
const decode = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Union([artifact, script, finished])),
);

export const compilation = Effect.fn("oxlint.compilation")(function* (
  cwd: string,
  stdout: string,
  target?: string,
) {
  const events = yield* Effect.forEach(stdout.trim().split(/\r?\n/u), (line) => decode(line)).pipe(
    Effect.mapError(() => new BuildError({ message: "Invalid Cargo build event" })),
  );
  const artifacts = events.filter((event) => event.reason === "compiler-artifact");
  const roots = artifacts.filter(
    (event) =>
      event.manifest_path === `${cwd}/Cargo.toml` &&
      !(event.target.kind.length === 1 && event.target.kind[0] === "custom-build"),
  );
  const [addon] = roots;
  if (
    events.findIndex((event) => event.reason === "build-finished") !== events.length - 1 ||
    addon === undefined ||
    roots.length !== 1 ||
    addon.target.kind.length !== 1 ||
    addon.target.kind[0] !== "cdylib" ||
    addon.target.src_path !== `${cwd}/src/native.rs` ||
    addon.target.name !== "oxlint_effect" ||
    addon.filenames.length !== 1 ||
    addon.filenames[0]?.endsWith("/liboxlint_effect.dylib") !== true ||
    (target !== undefined &&
      addon.filenames[0] !== `${target}/aarch64-apple-darwin/release/liboxlint_effect.dylib`)
  ) {
    return yield* new BuildError({ message: "Expected one completed Cargo addon build" });
  }
  return { addonFresh: addon.fresh, rebuilt: artifacts.filter((event) => !event.fresh).length };
});
