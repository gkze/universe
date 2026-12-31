/**
 * Discover a device's linked packages, resolve dotfiles, tools, and variables
 * into a deterministic plan and fingerprint it for materialization.
 */
import type {
  ComposedDotfile,
  CompositionOptions,
  Ctx,
  DevicePlan,
  DotfileValue,
  Source,
} from "#CompositionConfig";
import {
  absent,
  context,
  fail,
  guard,
  isAbsent,
  parseDotfile,
  readConfig,
  statOf,
} from "#CompositionConfig";
import { compareCodeUnits, sha256Hex } from "#Digest";
import { Effect } from "effect";
import type { Schema } from "effect";

const manifestOf = Effect.fn("Composition.manifestOf")(function* (
  ctx: Ctx,
  directory: string,
  name: string,
) {
  const manifest = ctx.path.join(directory, "mise.toml");
  const info = yield* statOf(ctx, manifest);
  if (isAbsent(info) || info.type !== "File") {
    return yield* fail("MissingManifest", `Missing mise.toml for ${name} at ${manifest}`, [name]);
  }
  return manifest;
});
const deviceSource = Effect.fn("Composition.deviceSource")(function* (
  ctx: Ctx,
  configDir: string,
  configFile: string,
) {
  const info = yield* statOf(ctx, configFile);
  if (isAbsent(info) || info.type !== "File") {
    return absent;
  }
  const config = yield* readConfig(ctx, configFile);
  return {
    owner: "device",
    kind: "device",
    directory: configDir,
    manifest: configFile,
    config,
  } satisfies Source;
});
const packageSource = Effect.fn("Composition.packageSource")(function* (
  ctx: Ctx,
  confDir: string,
  name: string,
) {
  const linkPath = ctx.path.join(confDir, name);
  const info = yield* statOf(ctx, linkPath);
  if (isAbsent(info) || info.type !== "SymbolicLink") {
    return absent;
  }
  const target = yield* guard(ctx.fs.readLink(linkPath));
  const directory = ctx.path.resolve(confDir, target);
  const manifest = yield* manifestOf(ctx, directory, name);
  const config = yield* readConfig(ctx, manifest);
  const kind = name === "user" ? "user" : "package";
  return { owner: name, kind, directory, manifest, config } satisfies Source;
});
const collectSources = Effect.fn("Composition.collectSources")(function* (
  ctx: Ctx,
  confDir: string,
  names: readonly string[],
) {
  const sources: Source[] = [];
  for (const name of names) {
    const source = yield* packageSource(ctx, confDir, name);
    if (!isAbsent(source)) {
      sources.push(source);
    }
  }
  return sources;
});
const resolveSources = Effect.fn("Composition.resolveSources")(function* (
  ctx: Ctx,
  root: string,
  order: "ascending" | "descending",
) {
  const configDir = ctx.path.join(root, "mise-config");
  const confDir = ctx.path.join(configDir, "conf.d");
  const configFile = ctx.path.join(configDir, "config.toml");
  const device = yield* deviceSource(ctx, configDir, configFile);
  const names = (yield* guard(ctx.fs.readDirectory(confDir))).toSorted();
  const ordered = order === "descending" ? names.toReversed() : names;
  const packages = yield* collectSources(ctx, confDir, ordered);
  return isAbsent(device) ? packages : [device, ...packages];
});
const discoverSources = Effect.fn("Composition.discoverSources")(function* (
  ctx: Ctx,
  deviceDirectory: string,
  order: "ascending" | "descending",
) {
  const root = ctx.path.resolve(deviceDirectory);
  const configDir = ctx.path.join(root, "mise-config");
  const confDir = ctx.path.join(configDir, "conf.d");
  const confInfo = yield* statOf(ctx, confDir);
  if (isAbsent(confInfo) || confInfo.type !== "Directory") {
    return yield* fail("InvalidDevice", `Missing ${confDir}`);
  }
  const sources = yield* resolveSources(ctx, root, order);
  return { root, configDir, sources };
});
const addDotfile = Effect.fn("Composition.addDotfile")(function* (
  ctx: Ctx,
  dotfiles: Map<string, ComposedDotfile>,
  {
    source,
    target,
    value,
  }: { readonly source: Source; readonly target: string; readonly value: DotfileValue },
) {
  const dotfile = yield* parseDotfile(ctx, { source, target, value });
  const prior = dotfiles.get(dotfile.path);
  if (prior !== undefined) {
    yield* fail("DotfileCollision", `Dotfiles collide at ${target}`, [prior.owner, source.owner]);
    return;
  }
  dotfiles.set(dotfile.path, dotfile);
});
const sourceDotfiles = Effect.fn("Composition.sourceDotfiles")(function* (
  ctx: Ctx,
  dotfiles: Map<string, ComposedDotfile>,
  source: Source,
) {
  const values = source.config.dotfiles ?? {};
  for (const target of Object.keys(values).toSorted()) {
    const value = values[target];
    if (value !== undefined) {
      yield* addDotfile(ctx, dotfiles, { source, target, value });
    }
  }
});
const composeDotfiles = Effect.fn("Composition.composeDotfiles")(function* (
  ctx: Ctx,
  sources: readonly Source[],
) {
  const dotfiles = new Map<string, ComposedDotfile>();
  for (const source of sources) {
    yield* sourceDotfiles(ctx, dotfiles, source);
  }
  return [...dotfiles.values()].toSorted((left, right) =>
    compareCodeUnits(left.target, right.target),
  );
});
const canonicalize = (value: Schema.Json): Schema.Json => {
  if (Array.isArray(value)) {
    return value.map((item: Schema.Json) => canonicalize(item));
  }
  if (typeof value === "object" && value) {
    const entries = Object.entries(value).toSorted(([left], [right]) =>
      compareCodeUnits(left, right),
    );
    return Object.fromEntries(entries.map(([key, item]) => [key, canonicalize(item)]));
  }
  return value;
};
const composeTools = Effect.fn("Composition.composeTools")(function* (sources: readonly Source[]) {
  const tools = new Map<string, { declaration: Schema.Json; owners: string[] }>();
  for (const source of sources) {
    for (const [name, value] of Object.entries(source.config.tools ?? {})) {
      const declaration = canonicalize(value);
      const existing = tools.get(name);
      if (existing === undefined) {
        tools.set(name, { declaration, owners: [source.owner] });
      } else if (JSON.stringify(existing.declaration) !== JSON.stringify(declaration)) {
        return yield* fail(
          "ToolCollision",
          `Tool ${name} differs between ${existing.owners[0]} and ${source.owner}`,
          [existing.owners[0] ?? "", source.owner],
        );
      } else if (!existing.owners.includes(source.owner)) {
        existing.owners.push(source.owner);
      }
    }
  }
  return [...tools.entries()]
    .toSorted(([left], [right]) => compareCodeUnits(left, right))
    .map(([name, item]) => ({
      name,
      owners: item.owners.toSorted(),
      declaration: item.declaration,
    }));
});
const composeVariables = Effect.fn("Composition.composeVariables")(function* (
  sources: readonly Source[],
) {
  const variables = new Map<string, { value: Schema.Json; owners: string[] }>();
  for (const source of sources) {
    for (const [name, raw] of Object.entries(source.config.vars ?? {})) {
      const value = canonicalize(raw);
      const existing = variables.get(name);
      if (existing === undefined) {
        variables.set(name, { value, owners: [source.owner] });
      } else if (JSON.stringify(existing.value) !== JSON.stringify(value)) {
        return yield* fail(
          "VariableCollision",
          `Variable ${name} differs between ${existing.owners[0]} and ${source.owner}`,
          [existing.owners[0] ?? "", source.owner],
        );
      } else if (!existing.owners.includes(source.owner)) {
        existing.owners.push(source.owner);
      }
    }
  }
  return [...variables.entries()]
    .toSorted(([left], [right]) => compareCodeUnits(left, right))
    .map(([name, item]) => ({ name, owners: item.owners.toSorted(), value: item.value }));
});
const portablePath = (ctx: Ctx, root: string, file: string): string => {
  const relative = ctx.path.relative(root, file);
  return relative === "" ? "." : relative.split(ctx.path.sep).join("/");
};
const fingerprint = (ctx: Ctx, root: string, plan: Omit<DevicePlan, "digest">): string => {
  const portable = {
    device: { name: plan.device.name },
    packages: plan.packages.map((pkg) => ({
      name: pkg.name,
      kind: pkg.kind,
      directory: portablePath(ctx, root, pkg.directory),
      dotfiles: pkg.dotfiles,
      tools: pkg.tools,
      vars: pkg.vars,
    })),
    dotfiles: plan.dotfiles.map((dotfile) => ({
      target: dotfile.target,
      path: dotfile.path,
      owner: dotfile.owner,
      ...(dotfile.source === undefined ? {} : { source: dotfile.source }),
      ...(dotfile.content === undefined ? {} : { content: dotfile.content }),
      ...(dotfile.mode === undefined ? {} : { mode: dotfile.mode }),
      ...(dotfile.merge === undefined ? {} : { merge: dotfile.merge }),
      ...(dotfile.resolvedSource === undefined
        ? {}
        : { resolvedSource: portablePath(ctx, root, dotfile.resolvedSource) }),
    })),
    tools: plan.tools,
    vars: plan.vars,
  };
  return sha256Hex(JSON.stringify(portable));
};
const buildPlan = Effect.fn("Composition.buildPlan")(function* (
  ctx: Ctx,
  root: string,
  sources: readonly Source[],
) {
  const dotfiles = yield* composeDotfiles(ctx, sources);
  const tools = yield* composeTools(sources);
  const vars = yield* composeVariables(sources);
  const configuredDevice = sources.find((source) => source.kind === "device");
  const device = {
    name: ctx.path.basename(root),
    directory: root,
    manifest: configuredDevice?.manifest ?? ctx.path.join(root, "mise-config", "config.toml"),
  };
  const packages = sources
    .filter((source) => source.kind !== "device")
    .toSorted((left, right) => compareCodeUnits(left.owner, right.owner))
    .map((source) => ({
      name: source.owner,
      kind: source.kind === "user" ? ("user" as const) : ("package" as const),
      directory: source.directory,
      manifest: source.manifest,
      dotfiles: dotfiles.filter((item) => item.owner === source.owner).map((item) => item.target),
      tools: tools.filter((item) => item.owners.includes(source.owner)).map((item) => item.name),
      vars: vars.filter((item) => item.owners.includes(source.owner)).map((item) => item.name),
    }));
  const plan = { device, packages, dotfiles, tools, vars };
  return { ...plan, digest: fingerprint(ctx, root, plan) } satisfies DevicePlan;
});
export const composeDevice = Effect.fn("Composition.composeDevice")(function* (
  deviceDirectory: string,
  options?: CompositionOptions,
) {
  const ctx = yield* context;
  const discovered = yield* discoverSources(
    ctx,
    deviceDirectory,
    options?.discoveryOrder ?? "ascending",
  );
  const sources = discovered.sources.toSorted((left, right) =>
    compareCodeUnits(left.owner, right.owner),
  );
  return yield* buildPlan(ctx, discovered.root, sources);
});
