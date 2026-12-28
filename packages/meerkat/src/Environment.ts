import { Config, Effect, Option } from "effect";

// Native discovery and builds need configuration, never release credentials.
const base = ["HOME", "TMPDIR", "PATH", "CARGO_TARGET_DIR"];
const settings = {
  swift: [
    ...base,
    "DEVELOPER_DIR",
    "SDKROOT",
    "TOOLCHAINS",
    "SWIFT_EXEC",
    "MACOSX_DEPLOYMENT_TARGET",
    "SWIFTPM_MODULECACHE_OVERRIDE",
  ],
  cargo: [...base, "CARGO_HOME", "CARGO_BUILD_BUILD_DIR", "RUSTUP_HOME", "RUSTUP_TOOLCHAIN"],
};
export const environment = Effect.fn("meerkat.environment")(function* (
  tool: keyof typeof settings,
) {
  const values = yield* Effect.forEach(settings[tool], (name) =>
    Config.option(Config.String(name)).pipe(
      Effect.map((value) => (Option.isSome(value) ? [[name, value.value] as const] : [])),
    ),
  );
  return Object.fromEntries(values.flat());
});
