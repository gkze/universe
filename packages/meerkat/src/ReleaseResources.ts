/**
 * Only SwiftPM's product graph may select resources for the app.
 */
import { Console, Data, Effect, FileSystem, Path, Schema } from "effect";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";

class ResourcePlanError extends Data.TaggedError("ResourcePlanError")<{
  readonly message: string;
}> {}

const invalid = (message: string) => new ResourcePlanError({ message });
const name = Schema.NonEmptyString;
const filter = Schema.Struct({ platform: name, environment: Schema.optionalKey(Schema.String) });
const dependency = Schema.Struct({
  guid: name,
  platformFilters: Schema.optionalKey(Schema.Array(filter)),
});
const configuration = Schema.Struct({
  name,
  buildSettings: Schema.Struct({
    TARGET_NAME: Schema.optionalKey(name),
    PRODUCT_NAME: Schema.optionalKey(name),
    PACKAGE_RESOURCE_TARGET_KIND: Schema.optionalKey(name),
  }),
});
// Choosing the first Release entry would make resource membership depend
// on record order when SwiftPM supplies contradictory build settings.
const configurations = Schema.Array(configuration).check(
  Schema.makeFilter((items) => new Set(items.map((entry) => entry.name)).size === items.length),
);
const common = {
  guid: name,
  buildConfigurations: configurations,
  dependencies: Schema.Array(dependency),
};
const target = Schema.Union([
  Schema.Struct({ ...common, type: Schema.Literal("standard"), productTypeIdentifier: name }),
  Schema.Struct({ ...common, type: Schema.Literals(["packageProduct", "aggregate"]) }),
]);
const record = Schema.Union([
  Schema.Struct({ type: Schema.Literal("target"), contents: target }),
  Schema.Struct({ type: Schema.Literals(["workspace", "project"]) }),
]);
const pif = Schema.fromJsonString(Schema.Array(record));

const macDependency = ({ platformFilters = [] }: typeof dependency.Type) =>
  platformFilters.length === 0 ||
  platformFilters.some(
    ({ platform, environment }) => platform === "macos" && (environment ?? "") === "",
  );

type Target = typeof target.Type;
const release = (entry: Target) =>
  entry.buildConfigurations.find((config) => config.name === "Release")?.buildSettings;

const executable = Effect.fn("meerkat.executable")(function* (
  targets: readonly Target[],
  product: string,
) {
  const matches = targets.filter(
    (entry) =>
      entry.type === "standard" &&
      entry.productTypeIdentifier === "com.apple.product-type.tool" &&
      release(entry)?.TARGET_NAME === product,
  );
  const [match] = matches;
  if (matches.length !== 1 || match === undefined) {
    return yield* invalid(`Expected exactly one executable target for ${product}`);
  }
  return match.guid;
});

const resourceFile = Schema.NonEmptyString.check(Schema.isPattern(/^[\w.-]+$/u));
const bundleName = Effect.fn("meerkat.bundleName")(function* (entry: Target) {
  const settings = release(entry);
  if (
    settings?.PACKAGE_RESOURCE_TARGET_KIND !== "resource" ||
    settings.PRODUCT_NAME !== "$(TARGET_NAME)"
  ) {
    return yield* invalid(`Unrecognized resource product ${entry.guid}`);
  }
  return `${yield* Schema.decodeUnknownEffect(resourceFile)(settings.TARGET_NAME)}.bundle`;
});

const bundleOutputs = Effect.fn("meerkat.bundleOutputs")(function* (targets: readonly Target[]) {
  const resources = targets.filter(
    (entry) =>
      entry.type === "standard" && entry.productTypeIdentifier === "com.apple.product-type.bundle",
  );
  const bundles = yield* Effect.forEach(resources, bundleName);
  if (new Set(bundles.map((bundle) => bundle.toLowerCase())).size !== bundles.length) {
    return yield* invalid("Conflicting SwiftPM resource outputs");
  }
  return bundles.toSorted();
});

// SwiftPM runs tools during the build. Their dependencies can include binary
// plugins with no PIF target. None supply runtime resources to the app.
const runtimeTarget = (graph: ReadonlyMap<string, Target>, guid: string) => {
  const entry = graph.get(guid);
  if (entry === undefined) {
    return Effect.fail(invalid(`Unresolved SwiftPM dependency ${guid}`));
  }
  const host =
    entry.type === "standard" &&
    entry.productTypeIdentifier === "com.apple.product-type.tool.host-build";
  return Effect.succeed(host ? undefined : entry);
};

const closure = Effect.fn("meerkat.resourceClosure")(function* (
  graph: ReadonlyMap<string, Target>,
  roots: readonly string[],
) {
  const pending = new Set(roots);
  const reachable: Target[] = [];
  for (const guid of pending) {
    const entry = yield* runtimeTarget(graph, guid);
    if (entry !== undefined) {
      reachable.push(entry);
      for (const child of entry.dependencies.filter(macDependency)) {
        pending.add(child.guid);
      }
    }
  }
  return yield* bundleOutputs(reachable);
});

export const resourceBundles = Effect.fn("meerkat.resourceBundles")(function* (
  plan: string,
  products: readonly string[],
) {
  const model = yield* Schema.decodeEffect(pif)(plan);
  const targets = model.flatMap((entry) => (entry.type === "target" ? [entry.contents] : []));
  const graph = new Map(targets.map((entry) => [entry.guid, entry]));
  if (graph.size !== targets.length || products.length === 0) {
    return yield* invalid("Duplicate target identifiers or empty executable selection");
  }
  const roots = yield* Effect.forEach(products, (product) => executable(targets, product));
  return yield* closure(graph, roots);
});

const planLimit = 64_000_000;
const swift = (args: readonly string[]) =>
  Run.text(ChildProcess.make("swift", args, { extendEnv: true, stdin: "ignore" }), {
    maxOutputBytes: planLimit,
  });

const releaseArgs = (root: string) =>
  ["build", "-c", "release", "--package-path", root, "--force-resolved-versions"] as const;

const outputDirectory = Effect.fn("meerkat.outputDirectory")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const bin = (yield* swift([...releaseArgs(root), "--show-bin-path"])).trim();
  const scratch = path.join(root, ".build");
  if (
    !bin.startsWith(scratch + path.sep) ||
    path.normalize(bin) !== bin ||
    path.basename(bin).toLowerCase() !== "release" ||
    ((yield* fs.exists(bin)) && (yield* fs.realPath(bin)) !== bin)
  ) {
    return yield* invalid(`Unexpected SwiftPM release directory ${bin}`);
  }
  return bin;
});

export const prepareResources = Effect.fn("meerkat.prepareResources")(function* (
  root: string,
  products: readonly string[],
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const plan = yield* swift([
    "package",
    "--package-path",
    root,
    "--force-resolved-versions",
    "dump-pif",
  ]);
  const bundles = yield* resourceBundles(plan, products);
  const bin = yield* outputDirectory(root);
  const resources = bundles.map((bundle) => path.join(bin, bundle));
  // SwiftPM recopies declared resources. Clear just these generated outputs
  // so obsolete files inside a current bundle cannot survive a warm build.
  yield* Effect.forEach(resources, (bundle) => fs.remove(bundle, { recursive: true, force: true }));
  return { bin, resources };
});

export const buildSwiftTargets = Effect.fn("meerkat.buildSwiftTargets")(function* (
  pkgRoot: string,
  products: readonly string[],
) {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.realPath(pkgRoot);
  yield* Console.log("==> Building Swift release targets");
  const outputs = yield* prepareResources(root, products);
  yield* Run.terminal(["swift", ...releaseArgs(root)]);
  for (const bundle of outputs.resources) {
    if ((yield* fs.lstat(bundle)).type !== "Directory") {
      return yield* invalid(`Expected SwiftPM resource bundle at ${bundle}`);
    }
  }
  return outputs;
});
