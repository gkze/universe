/**
 * Boundary schemas, domain models, and typed errors for
 * `@universe/build-volume`.
 */
import { Schema } from "effect";

const uuid = Schema.String.check(Schema.isUUID());

/** Subset of `diskutil info -plist` keys we depend on. */
export const DiskInfo = Schema.Struct({
  APFSContainerReference: Schema.optionalKey(Schema.String),
  DeviceIdentifier: Schema.optionalKey(Schema.String),
  VolumeUUID: Schema.optionalKey(uuid),
  FilesystemName: Schema.optionalKey(Schema.String),
  MountPoint: Schema.optionalKey(Schema.String),
});
export type DiskInfo = typeof DiskInfo.Type;

/**
 * JSON codec for `diskutil info -plist` converted via `plutil -convert json`.
 */
export const DiskInfoJson = Schema.fromJsonString(DiskInfo);

/** Subset of an APFS volume entry from `diskutil apfs list -plist`. */
export const ApfsVolume = Schema.Struct({
  DeviceIdentifier: Schema.String,
  APFSVolumeUUID: Schema.optionalKey(uuid),
  Name: Schema.optionalKey(Schema.String),
});
export type ApfsVolume = typeof ApfsVolume.Type;

/** Subset of an APFS container entry from `diskutil apfs list -plist`. */
export const ApfsContainer = Schema.Struct({
  Volumes: Schema.Array(ApfsVolume),
});
export type ApfsContainer = typeof ApfsContainer.Type;

/** Subset of `diskutil apfs list -plist <container>` keys we depend on. */
export const ApfsList = Schema.Struct({
  Containers: Schema.Array(ApfsContainer),
});
export type ApfsList = typeof ApfsList.Type;

/**
 * JSON codec for `diskutil apfs list -plist` converted via `plutil -convert
 * json`.
 */
export const ApfsListJson = Schema.fromJsonString(ApfsList);

/**
 * Validated APFS volume name (non-empty plain segment without path separators).
 */
export const VolumeName = Schema.String.check(
  Schema.makeFilter((name) =>
    name.length > 0 && name !== "." && name !== ".." && !name.includes("/") && !name.includes("\\")
      ? true
      : "Volume name must be a non-empty plain name without path separators",
  ),
);

/** Desired state of the macOS build APFS volume. */
export const VolumeSpec = Schema.Struct({
  name: VolumeName,
  mountPoint: Schema.String,
  caseSensitive: Schema.Boolean,
  disableFseventsLog: Schema.Boolean,
  hidden: Schema.Boolean,
  owner: Schema.String,
});
export type VolumeSpec = typeof VolumeSpec.Type;

/** Device selected by the container lookup before checking its mount. */
const identity = Schema.Struct({
  container: Schema.String,
  deviceIdentifier: Schema.String,
  volumeUUID: uuid,
});
export type VolumeIdentity = typeof identity.Type;

/** Observed live state of the macOS build APFS volume. */
export const VolumeState = Schema.Union([
  Schema.Struct({
    _tag: Schema.Literal("Absent"),
    container: Schema.String,
  }),
  Schema.Struct({
    _tag: Schema.Literal("Unmounted"),
    ...identity.fields,
  }),
  Schema.Struct({
    _tag: Schema.Literal("Mounted"),
    ...identity.fields,
    ownedByUser: Schema.Boolean,
    spotlightDisabled: Schema.Boolean,
    metadataNeverIndexPresent: Schema.Boolean,
    eventsDirectory: Schema.String,
    fseventsNoLogPresent: Schema.Boolean,
    timeMachineExcluded: Schema.Boolean,
    hidden: Schema.Boolean,
  }),
]);
export type VolumeState = typeof VolumeState.Type;

/** A single idempotent reconciliation step to converge the build volume. */
export type PlanStep = (
  | {
      readonly _tag: "CreateVolume";
      readonly container: string;
      readonly format: "APFS" | "APFSX";
      readonly name: string;
    }
  | { readonly _tag: "MountVolume"; readonly deviceIdentifier: string }
  | { readonly _tag: "ChownVolume"; readonly mountPoint: string; readonly owner: string }
  | { readonly _tag: "DisableSpotlight"; readonly mountPoint: string }
  | { readonly _tag: "WriteMetadataNeverIndex"; readonly mountPoint: string }
  | { readonly _tag: "DisableFseventsLog"; readonly mountPoint: string }
  | { readonly _tag: "ExcludeTimeMachine"; readonly mountPoint: string }
  | { readonly _tag: "HideVolume"; readonly mountPoint: string }
) & { readonly basis?: { readonly spec: VolumeSpec; readonly state: VolumeState } };

/** Inspecting the macOS APFS volume state failed unexpectedly. */
export class ProbeError extends Schema.TaggedError<ProbeError>()("ProbeError", {
  message: Schema.String,
}) {}

/** Build volume is still out of sync after verification. */
export class DriftError extends Schema.TaggedError<DriftError>()("DriftError", {
  steps: Schema.Array(Schema.String),
}) {
  public override get message(): string {
    return `Build volume drifted (${String(this.steps.length)} pending steps): ${this.steps.join("; ")}`;
  }
}
