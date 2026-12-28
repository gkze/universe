import { ApfsListJson, DiskInfoJson, ProbeError } from "#Schema";
import { Effect, Schema } from "effect";
import type { VolumeIdentity, VolumeSpec } from "#Schema";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";

const decodeDiskInfo = Schema.decodeUnknownEffect(DiskInfoJson);
const decodeApfsList = Schema.decodeUnknownEffect(ApfsListJson);

/**
 * Run `diskutil <args>` and convert its XML plist stdout to JSON via `plutil`.
 */
const diskutilJson = Effect.fn("BuildVolume.diskutilJson")(function* (args: readonly string[]) {
  const pipeline = ChildProcess.make("/usr/sbin/diskutil", args, {
    extendEnv: true,
    stdin: "ignore",
  }).pipe(
    ChildProcess.pipeTo(
      ChildProcess.make("/usr/bin/plutil", ["-convert", "json", "-o", "-", "-"], {
        extendEnv: true,
      }),
    ),
  );
  return yield* Run.text(pipeline);
});

const probeContainer = Effect.fn("BuildVolume.probeContainer")(function* () {
  const dataInfoRaw = yield* diskutilJson(["info", "-plist", "/System/Volumes/Data"]);
  const { APFSContainerReference: container } = yield* decodeDiskInfo(dataInfoRaw);
  if (container === undefined) {
    return yield* Effect.fail(
      new ProbeError({
        message: "Unable to determine APFSContainerReference for /System/Volumes/Data",
      }),
    );
  }
  return container;
});

export const inventory = Effect.fn("BuildVolume.inventory")(function* (spec: VolumeSpec) {
  const container = yield* probeContainer();
  const list = yield* diskutilJson(["apfs", "list", "-plist", container]).pipe(
    Effect.flatMap(decodeApfsList),
  );
  const volumes = list.Containers.flatMap((entry) => entry.Volumes);
  const matches = volumes.filter((volume) => volume.Name === spec.name);
  if (matches.length > 1 || list.Containers.length !== 1) {
    return yield* Effect.fail(
      new ProbeError({ message: `Ambiguous APFS selection for ${spec.name}` }),
    );
  }
  const [match] = matches;
  return { container, volumes, match };
});

export const changed = (): ProbeError =>
  new ProbeError({ message: "APFS volume identity changed during reconciliation" });

const verifiedInfo = Effect.fn("BuildVolume.verifiedInfo")(function* (
  target: string,
  expected: VolumeIdentity,
) {
  const info = yield* diskutilJson(["info", "-plist", target]).pipe(Effect.flatMap(decodeDiskInfo));
  if (
    info.VolumeUUID?.toUpperCase() !== expected.volumeUUID ||
    info.DeviceIdentifier !== expected.deviceIdentifier ||
    info.APFSContainerReference !== expected.container
  ) {
    return yield* Effect.fail(changed());
  }
  return info;
});

const checkMount = Effect.fn("BuildVolume.checkMount")(function* (
  spec: VolumeSpec,
  identity: VolumeIdentity,
  info: typeof DiskInfoJson.Type,
) {
  const expected = spec.caseSensitive ? "Case-sensitive APFS" : "APFS";
  if (info.MountPoint !== spec.mountPoint || info.FilesystemName !== expected) {
    yield* Effect.fail(
      new ProbeError({
        message: `Expected ${expected} at ${spec.mountPoint} on ${identity.deviceIdentifier}`,
      }),
    );
  }
  const mounted = yield* verifiedInfo(spec.mountPoint, identity);
  if (mounted.MountPoint !== spec.mountPoint || mounted.FilesystemName !== expected) {
    yield* Effect.fail(changed());
  }
});

const locate = Effect.fn("BuildVolume.locate")(function* (
  spec: VolumeSpec,
  identity: VolumeIdentity,
) {
  const info = yield* verifiedInfo(identity.deviceIdentifier, identity);
  if (info.MountPoint === undefined || info.MountPoint.length === 0) {
    return { _tag: "Unmounted", ...identity } as const;
  }
  yield* checkMount(spec, identity, info);
  return { _tag: "Mounted", ...identity } as const;
});

export const select = Effect.fn("BuildVolume.select")(function* (
  spec: VolumeSpec,
  expected?: VolumeIdentity,
) {
  const { container, match } = yield* inventory(spec);
  if (match === undefined && expected === undefined) {
    return { _tag: "Absent", container } as const;
  }
  const volumeUUID = match?.APFSVolumeUUID?.toUpperCase();
  if (
    match === undefined ||
    volumeUUID === undefined ||
    (expected !== undefined &&
      (expected.container !== container ||
        expected.deviceIdentifier !== match.DeviceIdentifier ||
        expected.volumeUUID !== volumeUUID))
  ) {
    return yield* Effect.fail(changed());
  }
  const identity = { container, deviceIdentifier: match.DeviceIdentifier, volumeUUID };
  return yield* locate(spec, identity);
});

export const assertMounted = Effect.fn("BuildVolume.assertMounted")(function* (
  spec: VolumeSpec,
  expected: VolumeIdentity,
) {
  const selected = yield* select(spec, expected);
  if (selected._tag !== "Mounted") {
    yield* Effect.fail(changed());
  }
});
