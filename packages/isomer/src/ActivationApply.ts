/**
 * Inspect activation destinations, reject drift, switch generations, and record
 * the receipt plus rollback validation for managed links.
 */
import type { Absent, Ctx, Generation, Receipt } from "#ActivationStore";
import { Effect, PathFilter } from "effect";
import {
  absent,
  at,
  currentLink,
  currentTempPrefix,
  fail,
  filesDirectory,
  generationIdFromLink,
  generationsDirectory,
  guard,
  internalNames,
  isAbsent,
  isGenerationId,
  linkTextOf,
  receiptFile,
  record,
  statOf,
} from "#ActivationStore";
import {
  ensureDir,
  ensureGeneration,
  ensureObjects,
  generationAt as generationAtOf,
  readReceipt,
  validateGeneration as validateGenerationOf,
} from "#ActivationGeneration";
import { AtomicFile } from "effected/files/AtomicFile";
import { compareCodeUnits } from "#Digest";

export type Inspection = {
  readonly missing: readonly string[];
  readonly staleManaged: readonly string[];
  readonly preservedPaths: readonly string[];
};
export type RootState =
  | { readonly kind: "absent"; readonly receipt: Absent }
  | { readonly kind: "empty"; readonly receipt: Absent }
  | { readonly kind: "managed"; readonly receipt: Receipt };

const destOf = (ctx: Ctx, relative: string): string =>
  ctx.path.join(ctx.root, ...relative.split("/"));
const linkOf = (ctx: Ctx, relative: string): string =>
  ctx.path.join(ctx.root, currentLink, filesDirectory, ...relative.split("/"));
const managedPrefixOf = (ctx: Ctx): string =>
  `${ctx.path.join(ctx.root, currentLink, filesDirectory)}${ctx.path.sep}`;

const preservedOne = Effect.fn("Activation.preservedOne")(function* (ctx: Ctx, relative: string) {
  const full = destOf(ctx, relative);
  const info = yield* statOf(ctx, full);
  if (isAbsent(info) || info.type === "Directory") {
    return absent;
  }
  if (info.type !== "SymbolicLink") {
    return relative;
  }
  const link = yield* guard(ctx.fs.readLink(full));
  return link.startsWith(managedPrefixOf(ctx)) ? absent : relative;
});
const preservedPaths = Effect.fn("Activation.preservedPaths")(function* (ctx: Ctx) {
  const entries = yield* guard(
    ctx.fs.glob(PathFilter.select("**/*", { dot: true }), { root: ctx.root }),
  );
  const visible = entries.filter((relative) => {
    const [top] = relative.split("/");
    return top !== undefined && !internalNames.has(top);
  });
  const kept = yield* Effect.forEach(visible, (relative) => preservedOne(ctx, relative));
  return kept.filter((value): value is string => !isAbsent(value)).toSorted(compareCodeUnits);
});

const ancestorDrift = Effect.fn("Activation.ancestorDrift")(function* (ctx: Ctx, relative: string) {
  const segments = relative.split("/");
  const drift: string[] = [];
  let current = "";
  for (const [index, segment] of segments.entries()) {
    if (index > 0) {
      const info = yield* statOf(ctx, destOf(ctx, current));
      if (!isAbsent(info) && info.type !== "Directory") {
        drift.push(current);
      }
    }
    current = current === "" ? segment : `${current}/${segment}`;
  }
  return drift;
});
const mismatchedLink = Effect.fn("Activation.mismatchedLink")(function* (
  ctx: Ctx,
  relative: string,
  info: { readonly type: string },
) {
  if (info.type !== "SymbolicLink") {
    return true;
  }
  const link = yield* guard(ctx.fs.readLink(destOf(ctx, relative)));
  return link !== linkOf(ctx, relative);
});
const entryState = Effect.fn("Activation.entryState")(function* (ctx: Ctx, relative: string) {
  const drift = yield* ancestorDrift(ctx, relative);
  const target = destOf(ctx, relative);
  const info = yield* statOf(ctx, target);
  if (isAbsent(info)) {
    return { path: relative, drift, missing: true };
  }
  if (yield* mismatchedLink(ctx, relative, info)) {
    drift.push(relative);
  }
  return { path: relative, drift, missing: false };
});
const staleLink = Effect.fn("Activation.staleLink")(function* (ctx: Ctx, relative: string) {
  const target = destOf(ctx, relative);
  const info = yield* statOf(ctx, target);
  if (isAbsent(info) || info.type !== "SymbolicLink") {
    return absent;
  }
  const link = yield* guard(ctx.fs.readLink(target));
  return link === linkOf(ctx, relative) ? relative : absent;
});
const collectDrift = (states: readonly { readonly drift: readonly string[] }[]) =>
  [...new Set(states.flatMap((state) => state.drift))].toSorted(compareCodeUnits);
const staleManagedPaths = Effect.fn("Activation.staleManagedPaths")(function* (
  ctx: Ctx,
  entryPaths: readonly string[],
  previousPaths: readonly string[],
) {
  const wanted = new Set(entryPaths);
  const stale = yield* Effect.forEach(
    previousPaths.filter((relative) => !wanted.has(relative)),
    (relative) => staleLink(ctx, relative),
  );
  return stale.filter((value): value is string => !isAbsent(value)).toSorted(compareCodeUnits);
});
export const inspectDestination = Effect.fn("Activation.inspectDestination")(function* (
  ctx: Ctx,
  entryPaths: readonly string[],
  previousPaths: readonly string[],
) {
  const states = yield* Effect.forEach(entryPaths, (relative) => entryState(ctx, relative));
  const drift = collectDrift(states);
  if (drift.length > 0) {
    return yield* fail("DriftRefused", `Destination drift at ${drift.join(", ")}`, drift);
  }
  const missing = states.filter((state) => state.missing).map((state) => state.path);
  const staleManaged = yield* staleManagedPaths(ctx, entryPaths, previousPaths);
  return { missing, staleManaged, preservedPaths: yield* preservedPaths(ctx) } satisfies Inspection;
});

const validateCurrentEntry = Effect.fn("Activation.validateCurrentEntry")(function* (ctx: Ctx) {
  const file = at(ctx, currentLink);
  const info = yield* statOf(ctx, file);
  if (isAbsent(info)) {
    return;
  }
  if (info.type !== "SymbolicLink") {
    yield* fail("DriftRefused", `Unmanaged ${currentLink} entry in ${ctx.root}`, [currentLink]);
    return;
  }
  const link = yield* linkTextOf(ctx, file);
  if (isAbsent(link) || isAbsent(generationIdFromLink(link))) {
    yield* fail("DriftRefused", `Foreign ${currentLink} symlink in ${ctx.root}`, [currentLink]);
  }
});
export const inspectRoot = Effect.fn("Activation.inspectRoot")(function* (ctx: Ctx) {
  const rootInfo = yield* statOf(ctx, ctx.root);
  const names = isAbsent(rootInfo) ? [] : yield* guard(ctx.fs.readDirectory(ctx.root));
  if (names.length === 0) {
    const kind = isAbsent(rootInfo) ? ("absent" as const) : ("empty" as const);
    return { kind, receipt: absent } satisfies RootState;
  }
  const receipt = yield* readReceipt(ctx);
  if (isAbsent(receipt)) {
    return yield* fail("DriftRefused", `Root ${ctx.root} has no activation receipt`, names);
  }
  yield* validateCurrentEntry(ctx);
  return { kind: "managed", receipt } satisfies RootState;
});

export const switchCurrent = Effect.fn("Activation.switchCurrent")(function* (
  ctx: Ctx,
  generation: string,
) {
  if (!isGenerationId(generation)) {
    return yield* fail("InvalidGeneration", `Invalid generation id ${JSON.stringify(generation)}`);
  }
  const link = at(ctx, currentLink);
  const expected = ctx.path.join(generationsDirectory, generation);
  if ((yield* linkTextOf(ctx, link)) === expected) {
    return false;
  }
  const temporary = at(ctx, `${currentTempPrefix}${crypto.randomUUID()}`);
  const publish = guard(ctx.fs.rename(temporary, link)).pipe(
    Effect.onError(() => guard(ctx.fs.remove(temporary, { force: true })).pipe(Effect.ignore)),
  );
  yield* guard(ctx.fs.symlink(expected, temporary)).pipe(Effect.andThen(publish));
  return yield* record(ctx).pipe(Effect.as(true));
});
export const reconcileDestination = Effect.fn("Activation.reconcileDestination")(function* (
  ctx: Ctx,
  inspection: Inspection,
) {
  for (const relative of inspection.staleManaged) {
    if ((yield* staleLink(ctx, relative)) !== absent) {
      yield* guard(ctx.fs.remove(destOf(ctx, relative), { force: true }));
      yield* record(ctx);
    }
  }
  for (const relative of inspection.missing) {
    const destination = destOf(ctx, relative);
    yield* ensureDir(ctx, ctx.path.dirname(destination));
    yield* guard(ctx.fs.symlink(linkOf(ctx, relative), destination));
    yield* record(ctx);
  }
});
export const applySwitch = Effect.fn("Activation.applySwitch")(function* (
  ctx: Ctx,
  generation: string,
  inspection: Inspection,
) {
  yield* switchCurrent(ctx, generation);
  yield* reconcileDestination(ctx, inspection);
});
const ensureGenerationAndObjects = Effect.fn("Activation.ensureGenerationAndObjects")(function* (
  ctx: Ctx,
  generation: Generation,
) {
  yield* ensureDir(ctx, ctx.root);
  yield* ensureObjects(ctx, generation.entries);
  yield* ensureGeneration(ctx, generation);
});
export const applyGeneration = Effect.fn("Activation.applyGeneration")(function* (
  ctx: Ctx,
  generation: Generation,
  inspection: Inspection,
) {
  yield* ensureGenerationAndObjects(ctx, generation);
  yield* applySwitch(ctx, generation.id, inspection);
});
export const recordReceipt = Effect.fn("Activation.recordReceipt")(function* (
  ctx: Ctx,
  {
    prior,
    generation,
    pin,
  }: { readonly prior: Receipt | Absent; readonly generation: string; readonly pin: boolean },
) {
  const pins = new Set(isAbsent(prior) ? [] : prior.pinned);
  if (pin && generation !== "") {
    pins.add(generation);
  }
  const desired: Receipt = {
    version: 1,
    active: generation,
    pinned: [...pins].toSorted(compareCodeUnits),
  };
  const priorMatches =
    !isAbsent(prior) &&
    prior.active === desired.active &&
    prior.pinned.length === desired.pinned.length &&
    prior.pinned.every((value, index) => value === desired.pinned[index]);
  if (priorMatches) {
    return false;
  }
  yield* guard(
    AtomicFile.write(at(ctx, receiptFile), JSON.stringify(desired), { links: "replace" }),
  );
  yield* record(ctx);
  return true;
});

export const generationAt = Effect.fn("Activation.generationAt")(function* (
  ctx: Ctx,
  generation: string,
) {
  return yield* generationAtOf(ctx, generation);
});
export const validateGeneration = Effect.fn("Activation.validateGeneration")(function* (
  ctx: Ctx,
  generation: string,
) {
  return yield* validateGenerationOf(ctx, generation);
});
export const rollbackTarget = Effect.fn("Activation.rollbackTarget")(function* (
  ctx: Ctx,
  generation: string,
) {
  return yield* validateGeneration(ctx, generation);
});
