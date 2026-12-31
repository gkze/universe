/**
 * Verify, stage and publish immutable activation generations, cleaning any
 * interrupted staging directory on failure.
 */
import type { Absent, Ctx, Generation, Manifest, PreparedEntry } from "#ActivationStore";
import {
  ActivationError,
  absent,
  at,
  corrupt,
  executableMode,
  fail,
  fileMode,
  filesDirectory,
  generationsDirectory,
  guard,
  isAbsent,
  isGenerationId,
  manifestFile,
  manifestSchema,
  objectPrefix,
  receiptFile,
  receiptSchema,
  record,
  stagingPrefix,
  statOf,
  storeDirectory,
} from "#ActivationStore";
import { Effect, Schema } from "effect";
import { AtomicFile } from "effected/files/AtomicFile";
import { sha256Hex } from "#Digest";

export const ensureDir = Effect.fn("Activation.ensureDir")(function* (ctx: Ctx, directory: string) {
  const info = yield* statOf(ctx, directory);
  if (isAbsent(info)) {
    yield* guard(ctx.fs.makeDirectory(directory, { recursive: true }));
    yield* record(ctx);
  } else if (info.type !== "Directory") {
    yield* fail("IOFailure", `Expected a directory at ${directory}`);
  }
});
const decodeManifest = Schema.decodeEffect(Schema.fromJsonString(manifestSchema), {
  onExcessProperty: "error",
});
const decodeReceipt = Schema.decodeEffect(Schema.fromJsonString(receiptSchema), {
  onExcessProperty: "error",
});
export const readReceipt = Effect.fn("Activation.readReceipt")(function* (ctx: Ctx) {
  const file = at(ctx, receiptFile);
  const info = yield* statOf(ctx, file);
  if (isAbsent(info)) {
    return absent;
  }
  if (info.type !== "File") {
    return yield* fail("DriftRefused", `Receipt ${file} is not a regular file`, [receiptFile]);
  }
  const text = yield* guard(ctx.fs.readFileString(file));
  return yield* decodeReceipt(text).pipe(
    Effect.mapError(
      (cause) =>
        new ActivationError({
          reason: "DriftRefused",
          detail: `Invalid receipt ${file}: ${String(cause)}`,
          paths: [receiptFile],
        }),
    ),
  );
});
export const readManifestFile = Effect.fn("Activation.readManifestFile")(function* (
  ctx: Ctx,
  file: string,
) {
  const info = yield* statOf(ctx, file);
  if (isAbsent(info)) {
    return absent;
  }
  if (info.type !== "File") {
    return yield* corrupt(`Manifest ${file} is not a regular file`);
  }
  const text = yield* guard(ctx.fs.readFileString(file));
  return yield* decodeManifest(text).pipe(
    Effect.mapError(
      (cause) =>
        new ActivationError({
          reason: "ObjectCorrupt",
          detail: `Invalid manifest ${file}: ${String(cause)}`,
        }),
    ),
  );
});
const verifiedManifest = (
  generation: string,
  manifest: Manifest | Absent,
): Effect.Effect<Manifest | Absent, ActivationError> => {
  if (isAbsent(manifest)) {
    return Effect.succeed(absent);
  }
  if (manifest.generation !== generation) {
    return corrupt(`Generation ${generation} manifest names ${manifest.generation}`);
  }
  return Effect.succeed(manifest);
};
export const generationAt = Effect.fn("Activation.generationAt")(function* (
  ctx: Ctx,
  generation: string,
) {
  if (!isGenerationId(generation)) {
    return yield* fail("InvalidGeneration", `Invalid generation id ${JSON.stringify(generation)}`);
  }
  const directory = at(ctx, generationsDirectory, generation);
  const info = yield* statOf(ctx, directory);
  if (isAbsent(info) || info.type !== "Directory") {
    return absent;
  }
  const manifest = yield* readManifestFile(ctx, ctx.path.join(directory, manifestFile));
  return yield* verifiedManifest(generation, manifest);
});
export const checkObject = Effect.fn("Activation.checkObject")(function* (ctx: Ctx, sha: string) {
  const file = at(ctx, storeDirectory, `${objectPrefix}${sha}`);
  const info = yield* statOf(ctx, file);
  if (isAbsent(info)) {
    return "missing" as const;
  }
  if (info.type !== "File") {
    return yield* corrupt(`Object ${sha} is not a regular file`);
  }
  const bytes = yield* guard(ctx.fs.readFile(file));
  if (sha256Hex(bytes) !== sha) {
    return yield* corrupt(`Object ${sha} failed verification`);
  }
  return "present" as const;
});
const writeObject = Effect.fn("Activation.writeObject")(function* (ctx: Ctx, entry: PreparedEntry) {
  yield* ensureDir(ctx, at(ctx, storeDirectory));
  const file = at(ctx, storeDirectory, `${objectPrefix}${entry.digest}`);
  yield* guard(AtomicFile.write(file, entry.bytes, { links: "replace" }));
  yield* record(ctx);
  const bytes = yield* guard(ctx.fs.readFile(file));
  if (sha256Hex(bytes) !== entry.digest) {
    yield* corrupt(`Object ${entry.digest} failed verification`);
  }
});
export const ensureObjects = Effect.fn("Activation.ensureObjects")(function* (
  ctx: Ctx,
  entries: readonly PreparedEntry[],
) {
  for (const entry of entries) {
    if ((yield* checkObject(ctx, entry.digest)) === "missing") {
      yield* writeObject(ctx, entry);
    }
  }
});

export const verifyFiles = Effect.fn("Activation.verifyFiles")(function* (
  ctx: Ctx,
  directory: string,
  manifest: Manifest,
) {
  for (const entry of manifest.entries) {
    const file = ctx.path.join(directory, filesDirectory, ...entry.path.split("/"));
    const info = yield* statOf(ctx, file);
    if (isAbsent(info) || info.type !== "File") {
      yield* corrupt(`Generation file ${entry.path} is missing`);
    }
    const bytes = yield* guard(ctx.fs.readFile(file));
    if (sha256Hex(bytes) !== entry.digest) {
      yield* corrupt(`Generation file ${entry.path} failed verification`);
    }
  }
});

const writeStageEntry = Effect.fn("Activation.writeStageEntry")(function* (
  ctx: Ctx,
  { files, entry }: { readonly files: string; readonly entry: PreparedEntry },
) {
  const file = ctx.path.join(files, ...entry.path.split("/"));
  const parent = ctx.path.dirname(file);
  if (isAbsent(yield* statOf(ctx, parent))) {
    yield* guard(ctx.fs.makeDirectory(parent, { recursive: true }));
    yield* record(ctx);
  }
  yield* guard(ctx.fs.writeFile(file, entry.bytes, { mode: fileMode }));
  yield* record(ctx);
  if (entry.executable) {
    yield* guard(ctx.fs.chmod(file, executableMode));
    yield* record(ctx);
  }
});
export const stageGeneration = Effect.fn("Activation.stageGeneration")(function* (
  ctx: Ctx,
  generation: Generation,
) {
  yield* ensureDir(ctx, at(ctx, generationsDirectory));
  const staging = yield* guard(
    ctx.fs.makeTempDirectory({ directory: at(ctx, generationsDirectory), prefix: stagingPrefix }),
  );
  yield* record(ctx);
  const publish = Effect.gen(function* () {
    const files = ctx.path.join(staging, filesDirectory);
    yield* guard(ctx.fs.makeDirectory(files, { recursive: true }));
    yield* record(ctx);
    yield* guard(
      ctx.fs.writeFileString(
        ctx.path.join(staging, manifestFile),
        JSON.stringify(generation.manifest),
      ),
    );
    yield* record(ctx);
    for (const entry of generation.entries) {
      yield* writeStageEntry(ctx, { files, entry });
    }
    yield* verifyFiles(ctx, staging, generation.manifest);
    yield* guard(ctx.fs.rename(staging, at(ctx, generationsDirectory, generation.id)));
    yield* record(ctx);
  });
  yield* publish.pipe(
    Effect.onError(() =>
      guard(ctx.fs.remove(staging, { recursive: true, force: true })).pipe(Effect.ignore),
    ),
  );
});
export const ensureGeneration = Effect.fn("Activation.ensureGeneration")(function* (
  ctx: Ctx,
  generation: Generation,
) {
  const directory = at(ctx, generationsDirectory, generation.id);
  const existing = yield* readManifestFile(ctx, ctx.path.join(directory, manifestFile));
  if (!isAbsent(existing)) {
    if (JSON.stringify(existing) !== JSON.stringify(generation.manifest)) {
      yield* corrupt(`Generation ${generation.id} does not match its identity`);
    }
    yield* verifyFiles(ctx, directory, generation.manifest);
  } else if (isAbsent(yield* statOf(ctx, directory))) {
    yield* stageGeneration(ctx, generation);
  } else {
    yield* corrupt(`Generation ${generation.id} is incomplete`);
  }
});
export const validateGeneration = Effect.fn("Activation.validateGeneration")(function* (
  ctx: Ctx,
  generation: string,
) {
  if (!isGenerationId(generation)) {
    return yield* fail("InvalidGeneration", `Invalid generation id ${JSON.stringify(generation)}`);
  }
  const manifest = yield* generationAt(ctx, generation);
  if (isAbsent(manifest)) {
    return yield* fail("GenerationMissing", `Generation ${generation} is missing`);
  }
  yield* verifyFiles(ctx, at(ctx, generationsDirectory, generation), manifest);
  for (const entry of manifest.entries) {
    if ((yield* checkObject(ctx, entry.digest)) === "missing") {
      return yield* corrupt(`Missing store object ${entry.digest}`);
    }
  }
  return manifest;
});
