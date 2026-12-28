import { Effect, FileSystem, Option } from "effect";
import type { VolumeIdentity, VolumeSpec, VolumeState } from "#Schema";
import { ChildProcess } from "effect/process";
import { ProbeError } from "#Schema";
import { Run } from "effected/commands/Run";
import { invoke } from "#MarkerCommand";

const probeOwner = (mountPoint: string, owner: string) =>
  Run.text(
    ChildProcess.make("/usr/bin/stat", ["-f", "%Su", mountPoint], {
      extendEnv: true,
      stdin: "ignore",
    }),
    { trim: false },
  ).pipe(Effect.map((out) => out.trim() === owner));

const probeHidden = (mountPoint: string) =>
  Run.text(
    ChildProcess.make("/usr/bin/stat", ["-f", "%Sf", mountPoint], {
      extendEnv: true,
      stdin: "ignore",
    }),
    { trim: false },
  ).pipe(Effect.map((out) => out.trim().split(",").includes("hidden")));

const status = (out: string, yes: RegExp, no: RegExp) =>
  yes.test(out) === no.test(out)
    ? Effect.fail(new ProbeError({ message: "Unknown volume service status" }))
    : Effect.succeed(yes.test(out));

const probeSpotlightDisabled = (mountPoint: string) =>
  Run.text(ChildProcess.make("mdutil", ["-s", mountPoint], { extendEnv: true, stdin: "ignore" }), {
    trim: false,
  }).pipe(
    Effect.flatMap((out) =>
      status(
        out,
        /^\s*Indexing(?: and searching)? disabled\.?\s*$/imu,
        /^\s*Indexing enabled\.?\s*$/imu,
      ),
    ),
  );

const probeTimeMachineExcluded = (mountPoint: string) =>
  Run.text(
    ChildProcess.make("tmutil", ["isexcluded", mountPoint], { extendEnv: true, stdin: "ignore" }),
    { trim: false },
  ).pipe(Effect.flatMap((out) => status(out, /^\[Excluded\]/mu, /^\[Included\]/mu)));

const marker = (target: string) =>
  FileSystem.FileSystem.use((fs) => fs.lstat(target)).pipe(
    Effect.flatMap((info) =>
      info.type === "File"
        ? Effect.succeed(true)
        : Effect.fail(new ProbeError({ message: `Unexpected marker type at ${target}` })),
    ),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(false)),
  );

const directoryId = Effect.fn("BuildVolume.directoryId")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const info = yield* fs
    .lstat(directory)
    .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.void));
  if (info === undefined) {
    return "absent";
  }
  if (info.type !== "Directory" || Option.isNone(info.ino)) {
    return yield* Effect.fail(new ProbeError({ message: `Unexpected directory at ${directory}` }));
  }
  return String(info.ino.value);
});

const probeEvents = Effect.fn("BuildVolume.probeEvents")(function* (
  spec: VolumeSpec,
  identity: VolumeIdentity,
  allowInspection: boolean,
) {
  const absent = { eventsDirectory: "absent", fseventsNoLogPresent: false };
  if (!spec.disableFseventsLog) {
    return absent;
  }
  const directory = `${spec.mountPoint}/.fseventsd`;
  const eventsDirectory = yield* directoryId(directory);
  if (eventsDirectory === "absent") {
    return absent;
  }
  const check = marker(`${directory}/no_log`);
  const fseventsNoLogPresent = yield* allowInspection
    ? check.pipe(
        Effect.catchReason("PlatformError", "PermissionDenied", () =>
          invoke(spec, identity, {
            operation: "inspect",
            argument: eventsDirectory,
          }),
        ),
      )
    : check;
  return { eventsDirectory, fseventsNoLogPresent };
});

export const probeMounted = Effect.fn("BuildVolume.probeMounted")(function* (
  spec: VolumeSpec,
  identity: VolumeIdentity,
  allowInspection: boolean,
) {
  const [
    ownedByUser,
    spotlightDisabled,
    metadataNeverIndexPresent,
    events,
    timeMachineExcluded,
    hidden,
  ] = yield* Effect.all(
    [
      probeOwner(spec.mountPoint, spec.owner),
      probeSpotlightDisabled(spec.mountPoint),
      marker(`${spec.mountPoint}/.metadata_never_index`),
      probeEvents(spec, identity, allowInspection),
      probeTimeMachineExcluded(spec.mountPoint),
      probeHidden(spec.mountPoint),
    ],
    { concurrency: "unbounded" },
  );

  const state: VolumeState = {
    _tag: "Mounted",
    ...identity,
    ownedByUser,
    spotlightDisabled,
    metadataNeverIndexPresent,
    ...events,
    timeMachineExcluded,
    hidden,
  };
  return state;
});
