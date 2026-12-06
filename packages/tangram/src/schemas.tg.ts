/**
 * Single source of truth for Tangram-side Effect `Schema` boundary contracts
 * and `Schema.fromJsonString` JSON codecs.
 */
import { Schema } from "./generated/effect.tg.ts";
import type * as SchemaTypes from "./generated/types/Schema.tg.ts";

/** Metadata exported by every `tangram.ts` module in the repository. */
export const PackageMetadataSchema = Schema.Struct({
  name: Schema.String,
  version: Schema.String,
  description: Schema.optional(Schema.String),
});

/** Type for `export const metadata` in `tangram.ts` modules. */
export type PackageMetadata = SchemaTypes.Schema.Type<typeof PackageMetadataSchema>;

/** Single file entry in a build manifest. */
export const EntrySchema = Schema.Struct({
  path: Schema.String,
  contents: Schema.String,
});

/** Input manifest decoded by `buildManifest`. */
export const ManifestSchema = Schema.Struct({
  name: Schema.String,
  version: Schema.String,
  entries: Schema.Array(EntrySchema),
});

/** Canonical JSON codec for `ManifestSchema` (pretty-printed). */
export const ManifestJson = Schema.fromJsonString(ManifestSchema, { space: 2 });

/** Decoded manifest type. */
export type ManifestInput = SchemaTypes.Schema.Type<typeof ManifestSchema>;

/** Manifest summary including its SHA-256 digest. */
export const ManifestSummarySchema = Schema.Struct({
  name: Schema.String,
  version: Schema.String,
  entries: Schema.Array(EntrySchema),
  sha256: Schema.String,
});

/** Canonical JSON codec for `ManifestSummarySchema`. */
export const ManifestSummaryJson = Schema.fromJsonString(ManifestSummarySchema, { space: 2 });

/** Verification payload emitted by `packages/tangram#verify`. */
export const VerifyResultSchema = Schema.Struct({
  ok: Schema.Boolean,
  label: Schema.String,
  schemaRejectionVerified: Schema.Boolean,
  memoryLayerVerified: Schema.Boolean,
  manifestFileId: Schema.String,
});

/** Canonical JSON codec for `VerifyResultSchema`. */
export const VerifyResultJson = Schema.fromJsonString(VerifyResultSchema, { space: 2 });

/** Non-artifact metadata for a single-file sandboxed check. */
export const FileCheckMetaSchema = Schema.Struct({
  toolName: Schema.String,
  filename: Schema.String,
  argsBefore: Schema.Array(Schema.String),
  argsAfter: Schema.Array(Schema.String),
  configName: Schema.optional(Schema.String),
  configFlag: Schema.optional(Schema.String),
});

/** Non-artifact metadata for a single LuaUnit test execution. */
export const LuaUnitMetaSchema = Schema.Struct({
  testRelPath: Schema.String,
});

/** Content-addressed receipt emitted by leaf checks and tests. */
export const ReceiptSchema = Schema.Struct({
  ok: Schema.Boolean,
  tool: Schema.String,
  target: Schema.String,
});

/** Canonical JSON codec for `ReceiptSchema`. */
export const ReceiptJson = Schema.fromJsonString(ReceiptSchema);

/** Decoded receipt payload type. */
export type Receipt = SchemaTypes.Schema.Type<typeof ReceiptSchema>;
