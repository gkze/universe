/**
 * SwiftPM links the release archive even for debug tests. Validate its
 * actual linker flags and deployment target before compiling Cargo products.
 */
import { Effect, FileSystem, Path, Schema } from "effect";
import { RuntimeInputError, runtimeInputs } from "#RuntimeInputs";
import { binary, cargoBuild, runtimeLibrary, workspace } from "#Cargo";
import type { CargoProduct } from "#Cargo";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { archive } from "#RuntimeArchive";
import { embedded } from "#EffectBundle";
import { environment } from "#Environment";
import { toolchain } from "#LintToolchain";

const invalid = (message: string) => new RuntimeInputError({ message });
const text = Schema.NonEmptyString;
const platformSchema = Schema.Struct({ platformName: text, version: text });
const options = Schema.Struct({ _0: Schema.Array(text) });
const setting = Schema.Struct({
  tool: text,
  kind: Schema.Struct({
    unsafeFlags: Schema.optionalKey(options),
  }),
});
const target = Schema.Struct({ name: text, settings: Schema.optionalKey(Schema.Array(setting)) });
const manifest = Schema.fromJsonString(
  Schema.Struct({ platforms: Schema.Array(platformSchema), targets: Schema.Array(target) }),
);

const linkerDirectory = Effect.fn("meerkat.linkerDirectory")(function* (
  entries: readonly (typeof target.Type)[],
) {
  const targets = entries.filter((entry) => entry.name === "CMeerkatRuntime");
  const settings = targets[0]?.settings ?? [];
  const flags = settings
    .filter((entry) => entry.tool === "linker")
    .flatMap(({ kind }) => {
      const { _0: args } = kind.unsafeFlags ?? { _0: [] };
      return args;
    });
  const [search, directory, link] = flags;
  const flagCount = 3;
  if (
    targets.length !== 1 ||
    flags.length !== flagCount ||
    search !== "-L" ||
    directory === undefined ||
    link !== `-l${runtimeLibrary.name}`
  ) {
    return yield* invalid(
      "Expected a single macOS platform and an explicit SwiftPM runtime linkage",
    );
  }
  return directory;
});

export const swiftRuntime = Effect.fn("meerkat.swiftRuntime")(function* (cwd: string) {
  const env = yield* environment("swift");
  const report = yield* Run.text(
    ChildProcess.make("swift", ["package", "dump-package"], {
      cwd,
      env,
      extendEnv: false,
      stdin: "ignore",
    }),
  );
  const model = yield* Schema.decodeEffect(manifest)(report);
  const platforms = model.platforms.filter((entry) => entry.platformName === "macos");
  const [mac] = platforms;
  if (mac === undefined || platforms.length !== 1) {
    return yield* invalid("Expected one macOS deployment target");
  }
  const directory = yield* linkerDirectory(model.targets);
  return {
    platform: { MACOSX_DEPLOYMENT_TARGET: mac.version },
    directory,
    library: runtimeLibrary.name,
  };
});

export const linkedRuntime = Effect.fn("meerkat.linkedRuntime")(function* (
  model: { readonly directory: string; readonly library: string },
  library: CargoProduct,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (!path.isAbsolute(model.directory) || model.library !== library.name) {
    yield* invalid("SwiftPM must link the runtime from a single absolute Cargo search path");
  }
  const candidate = path.join(model.directory, `lib${library.name}`);
  if (
    (yield* fs.realPath(`${candidate}.a`)) !== library.path ||
    (yield* fs.exists(`${candidate}.dylib`)) ||
    (yield* fs.exists(`${candidate}.tbd`))
  ) {
    yield* invalid("SwiftPM would link a different runtime than Cargo reported");
  }
});

export const prepareRuntime = Effect.fn("meerkat.prepareRuntime")(function* (root: string) {
  const model = yield* swiftRuntime(root);
  yield* embedded(root, false);
  yield* runtimeInputs(root);
  const report = yield* workspace(root);
  const library = yield* cargoBuild(root, runtimeLibrary, {
    report,
    env: {
      ...model.platform,
      RUSTY_V8_ARCHIVE: yield* archive(root),
    },
  });
  yield* linkedRuntime(model, library);
  const generator = yield* cargoBuild(root, binary("meerkat-runtime-bindgen"), {
    report,
    env: model.platform,
  });
  yield* Run.terminal([generator.path, "--check", library.path], { cwd: root });
  const lint = yield* cargoBuild(root, binary("meerkat-lint"), { report, env: model.platform });
  return {
    tools: yield* toolchain(root, lint),
    minimumMacOS: model.platform.MACOSX_DEPLOYMENT_TARGET,
  };
});
