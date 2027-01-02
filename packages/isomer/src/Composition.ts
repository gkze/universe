/**
 * Compose only reads a device's mise config and linked packages, produces a
 * deterministic plan, and materializes that plan through activation.
 */
import type { ActivationOptions, ActivationResult, GenerationEntry } from "#Activation";
import type {
  ComposedDotfile,
  CompositionError,
  Ctx,
  DevicePlan,
  MaterializeOptions,
  UnsupportedDotfile,
  UnsupportedDotfileReason,
} from "#CompositionConfig";
import { context, fail, failWith, guard, isAbsent, statOf } from "#CompositionConfig";
import { Effect } from "effect";
import type { FileSystem } from "effect";
import { activate } from "#Activation";
import { compareCodeUnits } from "#Digest";

export type {
  ComposedDotfile,
  ComposedPackage,
  ComposedTool,
  ComposedVariable,
  CompositionFailureReason,
  CompositionOptions,
  DevicePlan,
  MaterializeOptions,
  UnsupportedDotfile,
  UnsupportedDotfileReason,
} from "#CompositionConfig";
export { CompositionError } from "#CompositionConfig";
export { composeDevice } from "#CompositionPlan";
export type MaterializeResult = ActivationResult & {
  readonly unsupported: readonly UnsupportedDotfile[];
};
export type MaterializeDeviceOptions = MaterializeOptions & ActivationOptions;
type FileInfo = FileSystem.File.Info;
type ResolvedSource = { readonly path: string; readonly info: FileInfo };
type TreeState = {
  readonly source: ResolvedSource;
  readonly target: string;
  readonly visited: ReadonlySet<string>;
};
const standardModes = new Set<string | undefined>([undefined, "symlink"]);
const otherExecute = 0o001;
const groupExecute = 0o010;
const ownerExecute = 0o100;
const executableBits = [otherExecute, groupExecute, ownerExecute] as const;
const binaryBase = 2;
const isExecutable = (mode: number): boolean =>
  executableBits.some((bit) => Math.floor(mode / bit) % binaryBase === 1);
const confined = (ctx: Ctx, base: string, candidate: string): boolean => {
  const relative = ctx.path.relative(base, candidate);
  return (
    relative.length > 0 &&
    !ctx.path.isAbsolute(relative) &&
    relative
      .split(ctx.path.sep)
      .every((segment) => segment !== "" && segment !== "." && segment !== "..")
  );
};
const lstatSource = (ctx: Ctx, file: string): Effect.Effect<FileInfo, CompositionError> =>
  statOf(ctx, file).pipe(
    Effect.flatMap((info) =>
      isAbsent(info)
        ? fail("MissingSource", `Missing dotfile source ${file}`)
        : Effect.succeed(info),
    ),
  );
const resolveSource = (
  ctx: Ctx,
  base: string,
  candidate: string,
): Effect.Effect<ResolvedSource, CompositionError> =>
  Effect.gen(function* () {
    const present = yield* lstatSource(ctx, candidate);
    const root = yield* guard(ctx.fs.realPath(base));
    const resolved = yield* guard(ctx.fs.realPath(candidate));
    if (!confined(ctx, root, resolved))
      return yield* fail("UnsafeSource", `Dotfile source ${candidate} escapes ${base}`);

    const info = present.type === "SymbolicLink" ? yield* lstatSource(ctx, resolved) : present;
    return { path: resolved, info } satisfies ResolvedSource;
  });
const readEntry = (
  ctx: Ctx,
  resolved: ResolvedSource,
  relative: string,
): Effect.Effect<GenerationEntry, CompositionError> =>
  guard(ctx.fs.readFile(resolved.path)).pipe(
    Effect.map((content) => ({
      path: relative,
      content,
      executable: isExecutable(resolved.info.mode),
    })),
  );
const treeEntries = (
  ctx: Ctx,
  base: string,
  state: TreeState,
): Effect.Effect<readonly GenerationEntry[], CompositionError> =>
  Effect.gen(function* () {
    if (state.visited.has(state.source.path))
      return yield* fail("UnsafeSource", `Dotfile source directory loop at ${state.source.path}`);

    const visited = new Set([...state.visited, state.source.path]);
    const next = { ...state, visited };
    const listed = yield* guard(ctx.fs.readDirectoryEntries(state.source.path));
    const names = listed.map((item) => item.name).toSorted(compareCodeUnits);
    const nested = yield* Effect.forEach(names, (name) => {
      const relative = state.target === "" ? name : `${state.target}/${name}`;
      const candidate = ctx.path.join(state.source.path, name);
      return resolveSource(ctx, base, candidate).pipe(
        Effect.flatMap((resolved) => {
          if (resolved.info.type === "Directory")
            return treeEntries(ctx, base, { ...next, source: resolved, target: relative });

          if (resolved.info.type === "File")
            return readEntry(ctx, resolved, relative).pipe(Effect.map((entry) => [entry]));

          return fail("MissingSource", `Unsupported dotfile source entry ${resolved.path}`);
        }),
      );
    });
    return nested.flat();
  });
const externalSource = (ctx: Ctx, source: string): boolean =>
  source.startsWith("~/") || source.startsWith("/") || ctx.path.isAbsolute(source);
const unsupportedReason = (
  ctx: Ctx,
  dotfile: ComposedDotfile,
): UnsupportedDotfileReason | undefined => {
  if (dotfile.source !== undefined && externalSource(ctx, dotfile.source)) return "external-source";

  if (!standardModes.has(dotfile.mode)) return "unsupported-mode";

  if (dotfile.merge === true) return "unsupported-merge";

  return undefined;
};
const unsupportedOf = (ctx: Ctx, plan: DevicePlan): readonly UnsupportedDotfile[] => {
  const unsupported: UnsupportedDotfile[] = [];
  for (const dotfile of plan.dotfiles) {
    const reason = unsupportedReason(ctx, dotfile);
    if (reason !== undefined) unsupported.push({ target: dotfile.target, reason });
  }
  return unsupported;
};
const failUnsupported = (
  unsupported: readonly UnsupportedDotfile[],
): Effect.Effect<never, CompositionError> => {
  const details = unsupported.map((item) => `${item.target}: ${item.reason}`);
  return failWith({
    reason: "UnsupportedDotfile",
    detail: `Unsupported dotfile targets: ${details.join(", ")}`,
    sources: unsupported.map((item) => item.target),
    details,
  });
};
const ownerDirectories = (plan: DevicePlan): ReadonlyMap<string, string> =>
  new Map<string, string>([
    ["device", plan.device.directory] as const,
    ...plan.packages.map((pkg) => [pkg.name, pkg.directory] as const),
  ]);
const sourceFiles = Effect.fn("Composition.sourceFiles")(function* (
  ctx: Ctx,
  base: string,
  dotfile: ComposedDotfile,
) {
  if (dotfile.source === undefined || dotfile.resolvedSource === undefined)
    return yield* fail("InvalidConfig", `Dotfile ${dotfile.target} has no package source`);

  if (dotfile.source.split("/").includes(".."))
    return yield* fail(
      "UnsafeSource",
      `Dotfile source ${dotfile.source} traverses parent directories`,
    );

  const resolved = yield* resolveSource(ctx, base, dotfile.resolvedSource);
  if (resolved.info.type === "Directory")
    return yield* treeEntries(ctx, base, {
      source: resolved,
      target: dotfile.path,
      visited: new Set(),
    });

  if (resolved.info.type !== "File")
    return yield* fail("MissingSource", `Unsupported dotfile source ${resolved.path}`);

  return [yield* readEntry(ctx, resolved, dotfile.path)] satisfies readonly GenerationEntry[];
});
const materializeDotfile = Effect.fn("Composition.materializeDotfile")(function* (
  ctx: Ctx,
  base: string,
  dotfile: ComposedDotfile,
) {
  if (dotfile.content !== undefined)
    return [
      { path: dotfile.path, content: dotfile.content, executable: false },
    ] satisfies readonly GenerationEntry[];

  return yield* sourceFiles(ctx, base, dotfile);
});
const supportedEntries = Effect.fn("Composition.supportedEntries")(function* (
  ctx: Ctx,
  plan: DevicePlan,
) {
  const directories = ownerDirectories(plan);
  const supported = plan.dotfiles.filter(
    (dotfile) => unsupportedReason(ctx, dotfile) === undefined,
  );
  const entries: GenerationEntry[] = [];
  for (const dotfile of supported) {
    const directory = directories.get(dotfile.owner);
    if (directory === undefined)
      return yield* fail(
        "InvalidConfig",
        `Dotfile ${dotfile.target} has unknown owner ${dotfile.owner}`,
      );

    entries.push(...(yield* materializeDotfile(ctx, directory, dotfile)));
  }
  return entries;
});
export const materializeDevicePlan = Effect.fn("Composition.materializeDevicePlan")(function* (
  plan: DevicePlan,
  targetRoot: string,
  options?: MaterializeDeviceOptions,
) {
  const ctx = yield* context;
  const { skipUnsupported, ...activationOptions } = options ?? {};
  const unsupported = unsupportedOf(ctx, plan);
  if (skipUnsupported !== true && unsupported.length > 0)
    return yield* failUnsupported(unsupported);

  const entries = yield* supportedEntries(ctx, plan);
  const activation = yield* activate(targetRoot, { entries }, activationOptions);
  return { ...activation, unsupported } satisfies MaterializeResult;
});
