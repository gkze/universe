import { Config, Effect, FileSystem, Schema } from "effect";
import type { VolumeIdentity, VolumeSpec } from "#Schema";
import { changed, inventory } from "#Identity";
import { ProbeError } from "#Schema";
import { Run } from "effected/commands/Run";

// A pending record must survive interruption between addVolume and identification.
// Keep it outside the volume being provisioned.
const record = Effect.fn("BuildVolume.record")(function* (spec: VolumeSpec) {
  const home = yield* Config.String("HOME");
  const state = yield* Config.String("XDG_STATE_HOME").pipe(
    Config.withDefault(`${home}/.local/state`),
  );
  const directory = `${state}/universe/build-volume`;
  const path = `${directory}/${encodeURIComponent(spec.name)}.uuid`;
  return { directory, path };
});

export const checkRecord = Effect.fn("BuildVolume.checkRecord")(function* (
  spec: VolumeSpec,
  selected: VolumeIdentity | { _tag: "Absent" },
) {
  const fs = yield* FileSystem.FileSystem;
  const { path } = yield* record(spec);
  const saved = yield* fs
    .readFileString(path)
    .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.void));
  if (saved === undefined) {
    return;
  }
  if (saved === "pending") {
    yield* Effect.fail(
      new ProbeError({
        message: `Creation unconfirmed. Inspect APFS and ${path} before retrying.`,
      }),
    );
  }
  if (!("volumeUUID" in selected) || selected.volumeUUID !== saved) {
    yield* Effect.fail(changed());
  }
});

const begin = Effect.fn("BuildVolume.begin")(function* (spec: VolumeSpec) {
  const fs = yield* FileSystem.FileSystem;
  const { directory, path } = yield* record(spec);
  yield* fs.makeDirectory(directory, { recursive: true });
  yield* fs.writeFileString(path, "pending", { flag: "wx" });
  return path;
});

const commit = Effect.fn("BuildVolume.commit")(function* (path: string, uuid: string) {
  const fs = yield* FileSystem.FileSystem;
  const temporary = yield* fs.makeTempFileScoped({
    directory: path.slice(0, path.lastIndexOf("/")),
  });
  yield* fs.writeFileString(temporary, uuid);
  yield* fs.rename(temporary, path);
}, Effect.scoped);

const uuid = Schema.String.check(Schema.isUUID());
const knownIds = Schema.decodeUnknownEffect(Schema.Array(uuid));

const previous = Effect.fn("BuildVolume.previous")(function* (spec: VolumeSpec, container: string) {
  const before = yield* inventory(spec);
  if (before.match !== undefined || before.container !== container) {
    return yield* Effect.fail(changed());
  }
  return yield* knownIds(before.volumes.map((item) => item.APFSVolumeUUID));
});

export const create = Effect.fn("BuildVolume.create")(function* (
  spec: VolumeSpec,
  container: string,
) {
  const known = yield* previous(spec, container);
  const path = yield* begin(spec);
  yield* Run.terminal([
    "/usr/bin/sudo",
    "/usr/sbin/diskutil",
    "apfs",
    "addVolume",
    container,
    spec.caseSensitive ? "APFSX" : "APFS",
    spec.name,
  ]);
  const { match, container: actual } = yield* inventory(spec);
  if (
    actual !== container ||
    match?.APFSVolumeUUID === undefined ||
    known.some((id) => id.toUpperCase() === match.APFSVolumeUUID?.toUpperCase())
  ) {
    return yield* Effect.fail(
      new ProbeError({ message: "Cannot identify newly created APFS volume" }),
    );
  }
  yield* commit(path, match.APFSVolumeUUID.toUpperCase());
  return {
    container,
    deviceIdentifier: match.DeviceIdentifier,
    volumeUUID: match.APFSVolumeUUID.toUpperCase(),
  };
});
