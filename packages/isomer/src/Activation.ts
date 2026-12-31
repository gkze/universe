/**
 * Activate immutable generations in a disposable root: content-addressed
 * objects, linked destinations, drift refusal, recovery, and collection.
 */
import type {
  Absent,
  ActivationError,
  ActivationOptions,
  ActivationResult,
  Ctx,
  GarbageCollectionResult,
  Generation,
  GenerationSpec,
  Receipt,
} from "#ActivationStore";
import {
  absent,
  at,
  context,
  currentLink,
  fail,
  generationIdFromLink,
  generationsDirectory,
  guard,
  isAbsent,
  isGenerationId,
  isValidRelativePath,
  linkTextOf,
  objectPrefix,
  receiptFile,
  record,
  statOf,
  storeDirectory,
} from "#ActivationStore";
import {
  applyGeneration,
  applySwitch,
  generationAt,
  inspectDestination,
  inspectRoot,
  recordReceipt,
  rollbackTarget,
} from "#ActivationApply";
import { compareCodeUnits, sha256Hex } from "#Digest";
import { Effect } from "effect";
import { pruneGenerations } from "#ActivationRecovery";

export type {
  ActivationFailureReason,
  ActivationOptions,
  ActivationResult,
  GarbageCollectionResult,
  GenerationEntry,
  GenerationSpec,
  RecoveryResult,
} from "#ActivationStore";
export { ActivationError } from "#ActivationStore";
export { recover } from "#ActivationRecovery";

export const activationLayout = {
  storeDirectory,
  generationsDirectory,
  currentLink,
  receiptFile,
  objectPrefix,
} as const;

const validatePath = (input: string): Effect.Effect<string, ActivationError> =>
  isValidRelativePath(input)
    ? Effect.succeed(input)
    : fail("InvalidSpec", `Invalid path ${JSON.stringify(input)}`);
const prepare = Effect.fn("Activation.prepare")(function* (spec: GenerationSpec) {
  const entries = yield* Effect.forEach(spec.entries, (entry) =>
    validatePath(entry.path).pipe(
      Effect.map((relative) => {
        const bytes =
          typeof entry.content === "string"
            ? new TextEncoder().encode(entry.content)
            : entry.content;
        return {
          path: relative,
          bytes,
          digest: sha256Hex(bytes),
          executable: entry.executable ?? false,
        };
      }),
    ),
  );
  if (new Set(entries.map((entry) => entry.path)).size !== entries.length) {
    return yield* fail("InvalidSpec", "Activation entries must have distinct paths");
  }
  const sorted = entries.toSorted((left, right) => compareCodeUnits(left.path, right.path));
  const manifestEntries = sorted.map(({ path, digest: sha, executable }) => ({
    path,
    digest: sha,
    executable,
  }));
  const id = `gen-${sha256Hex(new TextEncoder().encode(JSON.stringify(manifestEntries)))}`;
  return {
    id,
    manifest: { version: 1, generation: id, entries: manifestEntries },
    entries: sorted,
  } satisfies Generation;
});
const activeId = Effect.fn("Activation.activeId")(function* (ctx: Ctx, receipt: Receipt | Absent) {
  const receiptActive = isAbsent(receipt) ? "" : receipt.active;
  if (receiptActive !== "") {
    return receiptActive;
  }
  const current = yield* linkTextOf(ctx, at(ctx, currentLink));
  return isAbsent(current) ? absent : generationIdFromLink(current);
});
const activePaths = Effect.fn("Activation.activePaths")(function* (
  ctx: Ctx,
  receipt: Receipt | Absent,
) {
  const active = yield* activeId(ctx, receipt);
  if (isAbsent(active)) {
    return [];
  }
  const manifest = yield* generationAt(ctx, active);
  return isAbsent(manifest) ? [] : manifest.entries.map((entry) => entry.path);
});
const readState = Effect.fn("Activation.readState")(function* (
  ctx: Ctx,
  receipt: Receipt | Absent,
) {
  return { receipt, previous: yield* activePaths(ctx, receipt) };
});

export const activate = Effect.fn("Activation.activate")(function* (
  rootInput: string,
  spec: GenerationSpec,
  options?: ActivationOptions,
) {
  const ctx = yield* context(rootInput);
  const state = yield* inspectRoot(ctx);
  const generation = yield* prepare(spec);
  const { receipt, previous } = yield* readState(ctx, state.receipt);
  const inspection = yield* inspectDestination(
    ctx,
    generation.entries.map((entry) => entry.path),
    previous,
  );
  yield* applyGeneration(ctx, generation, inspection);
  yield* recordReceipt(ctx, {
    prior: receipt,
    generation: generation.id,
    pin: options?.pin === true,
  });
  return {
    generationId: generation.id,
    mutatedCount: ctx.mutations.count,
    preservedPaths: inspection.preservedPaths,
  } satisfies ActivationResult;
});

export const rollback = Effect.fn("Activation.rollback")(function* (
  rootInput: string,
  generation: string,
  options?: ActivationOptions,
) {
  if (!isGenerationId(generation)) {
    return yield* fail("InvalidGeneration", `Invalid generation id ${JSON.stringify(generation)}`);
  }
  const ctx = yield* context(rootInput);
  const state = yield* inspectRoot(ctx);
  const manifest = yield* rollbackTarget(ctx, generation);
  const { receipt, previous } = yield* readState(ctx, state.receipt);
  const inspection = yield* inspectDestination(
    ctx,
    manifest.entries.map((entry) => entry.path),
    previous,
  );
  yield* applySwitch(ctx, generation, inspection);
  yield* recordReceipt(ctx, { prior: receipt, generation, pin: options?.pin === true });
  return {
    generationId: generation,
    mutatedCount: ctx.mutations.count,
    preservedPaths: inspection.preservedPaths,
  } satisfies ActivationResult;
});

const collectObject = Effect.fn("Activation.collectObject")(function* (
  ctx: Ctx,
  {
    file,
    sha,
    referenced,
  }: { readonly file: string; readonly sha: string; readonly referenced: ReadonlySet<string> },
) {
  const info = yield* statOf(ctx, file);
  if (isAbsent(info) || info.type !== "File") {
    return "retained" as const;
  }
  if (referenced.has(sha)) {
    return "retained" as const;
  }
  yield* guard(ctx.fs.remove(file, { recursive: true, force: true }));
  yield* record(ctx);
  return "collected" as const;
});
const collectObjects = Effect.fn("Activation.collectObjects")(function* (
  ctx: Ctx,
  {
    store,
    names,
    referenced,
  }: {
    readonly store: string;
    readonly names: readonly string[];
    readonly referenced: ReadonlySet<string>;
  },
) {
  let collected = 0;
  let retained = 0;
  for (const name of names.filter((item) => item.startsWith(objectPrefix))) {
    const state = yield* collectObject(ctx, {
      file: ctx.path.join(store, name),
      sha: name.slice(objectPrefix.length),
      referenced,
    });
    if (state === "collected") {
      collected += 1;
    } else {
      retained += 1;
    }
  }
  return { collectedCount: collected, retainedCount: retained } satisfies GarbageCollectionResult;
});
const referencedDigests = Effect.fn("Activation.referencedDigests")(function* (
  ctx: Ctx,
  ids: Iterable<string>,
) {
  const referenced = new Set<string>();
  for (const id of ids) {
    const manifest = yield* generationAt(ctx, id);
    if (!isAbsent(manifest)) {
      for (const entry of manifest.entries) {
        referenced.add(entry.digest);
      }
    }
  }
  return referenced;
});
const retainedIds = (receipt: Receipt): Set<string> => {
  const ids = new Set(receipt.pinned);
  if (receipt.active !== "") {
    ids.add(receipt.active);
  }
  return ids;
};
const collectStoreObjects = Effect.fn("Activation.collectStoreObjects")(function* (
  ctx: Ctx,
  referenced: ReadonlySet<string>,
) {
  const store = at(ctx, storeDirectory);
  const info = yield* statOf(ctx, store);
  if (isAbsent(info) || info.type !== "Directory") {
    return { collectedCount: 0, retainedCount: 0 } satisfies GarbageCollectionResult;
  }
  const names = yield* guard(ctx.fs.readDirectory(store));
  return yield* collectObjects(ctx, {
    store,
    names: names.toSorted(compareCodeUnits),
    referenced,
  });
});
export const collectGarbage = Effect.fn("Activation.collectGarbage")(function* (rootInput: string) {
  const ctx = yield* context(rootInput);
  const state = yield* inspectRoot(ctx);
  if (state.kind !== "managed") {
    return { collectedCount: 0, retainedCount: 0 } satisfies GarbageCollectionResult;
  }
  const retained = retainedIds(state.receipt);
  const referenced = yield* referencedDigests(ctx, retained);
  yield* pruneGenerations(ctx, retained);
  return yield* collectStoreObjects(ctx, referenced);
});
