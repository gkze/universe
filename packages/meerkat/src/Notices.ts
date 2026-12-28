/**
 * Collect attribution from the actual resolved dependencies and packaged tools.
 */
import { Effect, FileSystem, Path, Schema } from "effect";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";

const crate = Schema.Struct({
  name: Schema.String,
  version: Schema.String,
  license: Schema.NullOr(Schema.String),
  authors: Schema.Array(Schema.String),
  source: Schema.NullOr(Schema.String),
  manifest_path: Schema.String,
});
const pinSchema = Schema.Struct({
  location: Schema.String,
  state: Schema.Struct({ revision: Schema.String }),
});
const cargoSchema = Schema.Struct({ packages: Schema.Array(crate) });
const swiftSchema = Schema.Struct({ pins: Schema.Array(pinSchema) });
const cargoMetadata = Schema.decodeUnknownEffect(Schema.fromJsonString(cargoSchema));
const swiftPins = Schema.decodeUnknownEffect(Schema.fromJsonString(swiftSchema));

const notice = Effect.fn("meerkat.notice")(function* (directory: string, heading: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const files = (yield* fs.readDirectory(directory))
    .filter((name) => /^(?:licen[cs]es?|copying|notice|unlicense)(?:[.-].*)?$/iu.test(name))
    .toSorted();
  const contents = yield* Effect.forEach(files, (file) =>
    Effect.gen(function* () {
      const source = path.join(directory, file);
      return (yield* fs.stat(source)).type === "File" ? yield* fs.readFileString(source) : "";
    }),
  );
  return [heading, ...contents].join("\n").trim();
});

const rustNotices = Effect.fn("meerkat.rustNotices")(function* (root: string) {
  const path = yield* Path.Path;
  const metadata = yield* cargoMetadata(
    yield* Run.text(
      ChildProcess.make(
        "cargo",
        [
          "metadata",
          "--locked",
          "--format-version",
          "1",
          "--filter-platform",
          "aarch64-apple-darwin",
        ],
        {
          extendEnv: true,
          stdin: "ignore",
          cwd: root,
        },
      ),
      { trim: false },
    ),
  );
  return yield* Effect.forEach(
    metadata.packages.filter((pkg) => pkg.source !== null),
    (pkg) =>
      notice(
        path.dirname(pkg.manifest_path),
        [
          `${pkg.name} ${pkg.version} (${pkg.license ?? "see license"})`,
          pkg.authors.join(", "),
        ].join("\n"),
      ),
    { concurrency: 8 },
  );
});

export const writeNotices = Effect.fn("meerkat.writeNotices")(function* (
  root: string,
  tsrs: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const rust = yield* rustNotices(root);
  const resolved = yield* swiftPins(yield* fs.readFileString(path.join(root, "Package.resolved")));
  const swift = yield* Effect.forEach(resolved.pins, (pin) =>
    notice(
      path.join(root, ".build", "checkouts", path.basename(pin.location, ".git")),
      `${pin.location} @ ${pin.state.revision}`,
    ),
  );
  const tools = yield* Effect.forEach(["oxfmt", "oxlint"], (tool) =>
    Effect.gen(function* () {
      const npm = (yield* Run.text(
        ChildProcess.make("mise", ["where", `npm:${tool}`], { extendEnv: true, stdin: "ignore" }),
        { trim: false },
      )).trim();
      const binary = (yield* Run.text(
        ChildProcess.make("mise", ["where", `http:meerkat-${tool}`], {
          extendEnv: true,
          stdin: "ignore",
        }),
        { trim: false },
      )).trim();
      return yield* notice(
        path.join(npm, "node_modules", tool),
        `${tool} ${path.basename(binary)}`,
      );
    }),
  );
  const dest = path.join(root, ".build", "THIRD_PARTY_NOTICES");
  const entries = [yield* notice(tsrs, "tsrs and tsrs-lint"), ...tools, ...swift, ...rust];
  yield* fs.writeFileString(dest, `${entries.join("\n\n")}\n`);
  return dest;
});
