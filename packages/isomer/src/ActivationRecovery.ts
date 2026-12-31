/**
 * Recover interrupted activation state and prune orphaned objects from
 * the content-addressed store without touching user data.
 */
import type { Absent, Ctx, Manifest, Receipt, RecoveryResult } from "#ActivationStore";
import { Effect, Result } from "effect";
import {
  absent,
  at,
  context,
  currentLink,
  currentTempPrefix,
  generationIdFromLink,
  generationsDirectory,
  guard,
  isAbsent,
  isGenerationId,
  linkTextOf,
  record,
  stagingPrefix,
  statOf,
} from "#ActivationStore";
import {
  generationAt,
  inspectDestination,
  inspectRoot,
  reconcileDestination,
  recordReceipt,
  switchCurrent,
  validateGeneration,
} from "#ActivationApply";
import { compareCodeUnits } from "#Digest";

const removePath = Effect.fn("Activation.removePath")(function* (ctx: Ctx, file: string) {
  yield* guard(ctx.fs.remove(file, { recursive: true, force: true }));
  yield* record(ctx);
});
const cleanupStaging = Effect.fn("Activation.cleanupStaging")(function* (ctx: Ctx) {
  const generationDir = at(ctx, generationsDirectory);
  const info = yield* statOf(ctx, generationDir);
  if (isAbsent(info) || info.type !== "Directory") {
    return 0;
  }
  const names = yield* guard(ctx.fs.readDirectory(generationDir));
  const staging = names.filter((name) => name.startsWith(stagingPrefix)).toSorted(compareCodeUnits);
  yield* Effect.forEach(staging, (name) => removePath(ctx, ctx.path.join(generationDir, name)));
  return staging.length;
});
const cleanupTemps = Effect.fn("Activation.cleanupTemps")(function* (ctx: Ctx) {
  const names = yield* guard(ctx.fs.readDirectory(ctx.root));
  const temps = names
    .filter((name) => name.startsWith(currentTempPrefix))
    .toSorted(compareCodeUnits);
  yield* Effect.forEach(temps, (name) => removePath(ctx, at(ctx, name)));
});
const pruneGeneration = Effect.fn("Activation.pruneGeneration")(function* (
  ctx: Ctx,
  directory: string,
  name: string,
) {
  const target = ctx.path.join(directory, name);
  const info = yield* statOf(ctx, target);
  if (!isAbsent(info) && info.type === "Directory") {
    yield* removePath(ctx, target);
  }
});
export const pruneGenerations = Effect.fn("Activation.pruneGenerations")(function* (
  ctx: Ctx,
  retained: ReadonlySet<string>,
) {
  const directory = at(ctx, generationsDirectory);
  const info = yield* statOf(ctx, directory);
  if (isAbsent(info) || info.type !== "Directory") {
    return;
  }
  const names = yield* guard(ctx.fs.readDirectory(directory));
  for (const name of names.toSorted(compareCodeUnits)) {
    if (isGenerationId(name) && !retained.has(name)) {
      yield* pruneGeneration(ctx, directory, name);
    }
  }
});

type Candidate =
  | { readonly valid: true; readonly manifest: Manifest }
  | { readonly valid: false; readonly manifest: Manifest | Absent };
const manifestPaths = (manifest: Manifest | Absent): readonly string[] =>
  isAbsent(manifest) ? [] : manifest.entries.map((entry) => entry.path);
const reconcileGeneration = Effect.fn("Activation.reconcileGeneration")(function* (
  ctx: Ctx,
  manifest: Manifest,
  previousPaths: readonly string[],
) {
  const inspection = yield* inspectDestination(
    ctx,
    manifest.entries.map((entry) => entry.path),
    previousPaths,
  );
  yield* reconcileDestination(ctx, inspection);
});
const candidate = Effect.fn("Activation.candidate")(function* (ctx: Ctx, generation: string) {
  const validation = yield* Effect.result(validateGeneration(ctx, generation));
  if (Result.isSuccess(validation)) {
    return { valid: true, manifest: validation.success } satisfies Candidate;
  }
  if (validation.failure.reason === "IOFailure") {
    return yield* Effect.fail(validation.failure);
  }
  const manifest = yield* generationAt(ctx, generation).pipe(
    Effect.catchIf(
      (error) => error.reason === "ObjectCorrupt",
      () => Effect.succeed(absent),
    ),
  );
  return { valid: false, manifest } satisfies Candidate;
});
const pathsOf = Effect.fn("Activation.pathsOf")(function* (ctx: Ctx, generation: string | Absent) {
  if (isAbsent(generation)) {
    return [];
  }
  const manifest = yield* generationAt(ctx, generation).pipe(
    Effect.catchIf(
      (error) => error.reason === "ObjectCorrupt",
      () => Effect.succeed(absent),
    ),
  );
  return manifestPaths(manifest);
});
const restoreActive = Effect.fn("Activation.restoreActive")(function* (
  ctx: Ctx,
  generation: string,
  previous?: readonly string[],
) {
  const active = yield* candidate(ctx, generation);
  if (!active.valid) {
    return false;
  }
  yield* switchCurrent(ctx, generation);
  yield* reconcileGeneration(ctx, active.manifest, previous ?? manifestPaths(active.manifest));
  return true;
});
const clearBrokenSwitch = Effect.fn("Activation.clearBrokenSwitch")(function* (
  ctx: Ctx,
  receipt: Receipt,
) {
  const link = at(ctx, currentLink);
  if (isAbsent(yield* statOf(ctx, link))) {
    return;
  }
  yield* removePath(ctx, link);
  if (receipt.active !== "") {
    yield* recordReceipt(ctx, { prior: receipt, generation: "", pin: false });
  }
});
const adoptLink = Effect.fn("Activation.adoptLink")(function* (
  ctx: Ctx,
  {
    receipt,
    fromLink,
    active,
    manifest,
  }: {
    readonly receipt: Receipt;
    readonly fromLink: string;
    readonly active: string | Absent;
    readonly manifest: Manifest;
  },
) {
  const same = !isAbsent(active) && active === fromLink;
  const previous = same ? manifestPaths(manifest) : yield* pathsOf(ctx, active);
  yield* switchCurrent(ctx, fromLink);
  yield* reconcileGeneration(ctx, manifest, previous);
  if (!same) {
    yield* recordReceipt(ctx, { prior: receipt, generation: fromLink, pin: false });
  }
  return fromLink;
});
const recoverFromLink = Effect.fn("Activation.recoverFromLink")(function* (
  ctx: Ctx,
  {
    receipt,
    fromLink,
    active,
  }: {
    readonly receipt: Receipt;
    readonly fromLink: string;
    readonly active: string | Absent;
  },
) {
  const from = yield* candidate(ctx, fromLink);
  if (from.valid) {
    return yield* adoptLink(ctx, { receipt, fromLink, active, manifest: from.manifest });
  }
  if (!isAbsent(active) && active !== fromLink) {
    const restored = yield* restoreActive(ctx, active, manifestPaths(from.manifest));
    if (restored) {
      return active;
    }
  }
  yield* clearBrokenSwitch(ctx, receipt);
  return absent;
});
const recoverCurrent = Effect.fn("Activation.recoverCurrent")(function* (
  ctx: Ctx,
  receipt: Receipt,
  fromLink: string | Absent,
) {
  const active: string | Absent = receipt.active === "" ? absent : receipt.active;
  if (!isAbsent(fromLink)) {
    return yield* recoverFromLink(ctx, { receipt, fromLink, active });
  }
  if (isAbsent(active)) {
    return absent;
  }
  return (yield* restoreActive(ctx, active)) ? active : absent;
});
const recoverManaged = Effect.fn("Activation.recoverManaged")(function* (
  ctx: Ctx,
  receipt: Receipt,
) {
  const removedStaging = yield* cleanupStaging(ctx);
  yield* cleanupTemps(ctx);
  const before = ctx.mutations.count;
  const link = yield* linkTextOf(ctx, at(ctx, currentLink));
  const fromLink = isAbsent(link) ? absent : generationIdFromLink(link);
  const live = yield* recoverCurrent(ctx, receipt, fromLink);
  return {
    ...(isAbsent(live) ? {} : { generationId: live }),
    repaired: ctx.mutations.count > before,
    removedStaging,
    mutatedCount: ctx.mutations.count,
  } satisfies RecoveryResult;
});
export const recover = Effect.fn("Activation.recover")(function* (rootInput: string) {
  const ctx = yield* context(rootInput);
  const state = yield* inspectRoot(ctx);
  if (state.kind !== "managed") {
    return { repaired: false, removedStaging: 0, mutatedCount: 0 } satisfies RecoveryResult;
  }
  return yield* recoverManaged(ctx, state.receipt);
});
