/**
 * Host-side Effect `Schema` boundary contracts and `Schema.fromJsonString`
 * JSON codecs shared across `@universe/tangram` scripts and services.
 */
import { Schema } from "effect";

const VerifyResultSchema = Schema.Struct({
  ok: Schema.Boolean,
  label: Schema.String,
  schemaRejectionVerified: Schema.Boolean,
  memoryLayerVerified: Schema.Boolean,
  manifestFileId: Schema.String,
});

/** JSON string codec for `VerifyResultSchema`. */
export const VerifyResultJson = Schema.fromJsonString(VerifyResultSchema);

/** Decoded `#verify` payload type. */
export type VerifyResult = Schema.Schema.Type<typeof VerifyResultSchema>;

/** Health payload decoded at the `tangram_client` native boundary. */
export const HealthResponseSchema = Schema.Struct({
  version: Schema.String,
});

/** Decoded daemon health type. */
export type HealthResponse = Schema.Schema.Type<typeof HealthResponseSchema>;

/** Check-in result decoded at the `tangram_client` native boundary. */
export const CheckinResponseSchema = Schema.Struct({
  artifactId: Schema.String,
});
