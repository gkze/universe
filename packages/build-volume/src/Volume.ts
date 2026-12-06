/**
 * Live macOS APFS build-volume probing and reconciliation on Effect services.
 */
import * as Subprocess from "@universe/effect-bun/Subprocess";
import { ApfsListJson, DiskInfoJson, DriftError, ProbeError } from "#Schema";
import { Console, Effect, FileSystem, Match, Schema, Stream } from "effect";
import type { PlanStep, VolumeSpec, VolumeState } from "#Schema";
import { formatStep, plan } from "#Plan";
import { ChildProcess } from "effect/process";

const decodeDiskInfo = Schema.decodeUnknownEffect(DiskInfoJson);
const decodeApfsList = Schema.decodeUnknownEffect(ApfsListJson);

/** Run `diskutil <args>` and convert its XML plist stdout to JSON via `plutil`. */
const diskutilJson = Effect.fn("BuildVolume.diskutilJson")(function* (args: readonly string[]) {
  const pipeline = ChildProcess.make("diskutil", args, { extendEnv: true, stdin: "ignore" }).pipe(
    ChildProcess.pipeTo(
      ChildProcess.make("plutil", ["-convert", "json", "-o", "-", "-"], { extendEnv: true }),
    ),
  );
  const handle = yield* pipeline;
  const [stdout, stderr, exitCode] = yield* Effect.all(
    [
      Stream.mkString(Stream.decodeText(handle.stdout)),
      Stream.mkString(Stream.decodeText(handle.stderr)),
      handle.exitCode,
    ],
    { concurrency: "unbounded" },
  );
  if (exitCode !== 0) {
    const trimmed = stderr.trim();
    return yield* Effect.fail(
      new Subprocess.ExitError(
        trimmed.length > 0
          ? { argv: ["diskutil", ...args], exitCode, stderr: trimmed }
          : { argv: ["diskutil", ...args], exitCode },
      ),
    );
  }
  return stdout;
}, Effect.scoped);

const probeOwner = (mountPoint: string, owner: string) =>
  Subprocess.output(["/usr/bin/stat", "-f", "%Su", mountPoint]).pipe(
    Effect.map((out) => out.trim() === owner),
    Effect.orElseSucceed(() => false),
  );

const probeHidden = (mountPoint: string) =>
  Subprocess.output(["/usr/bin/stat", "-f", "%Sf", mountPoint]).pipe(
    Effect.map((out) => out.trim().split(",").includes("hidden")),
    Effect.orElseSucceed(() => false),
  );

const probeSpotlightDisabled = (mountPoint: string) =>
  Subprocess.output(["mdutil", "-s", mountPoint]).pipe(
    Effect.map((out) => /indexing disabled/iu.test(out)),
    Effect.orElseSucceed(() => false),
  );

const probeTimeMachineExcluded = (mountPoint: string) =>
  Subprocess.output(["tmutil", "isexcluded", mountPoint]).pipe(
    Effect.map((out) => out.includes("[Excluded]")),
    Effect.orElseSucceed(() => false),
  );

const exists = (targetPath: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.exists(targetPath);
  }).pipe(Effect.orElseSucceed(() => false));

const probeMounted = Effect.fn("BuildVolume.probeMounted")(function* (
  spec: VolumeSpec,
  container: string,
  deviceIdentifier: string,
) {
  const [
    ownedByUser,
    spotlightDisabled,
    metadataNeverIndexPresent,
    fseventsNoLogPresent,
    timeMachineExcluded,
    hidden,
  ] = yield* Effect.all(
    [
      probeOwner(spec.mountPoint, spec.owner),
      probeSpotlightDisabled(spec.mountPoint),
      exists(`${spec.mountPoint}/.metadata_never_index`),
      exists(`${spec.mountPoint}/.fseventsd/no_log`),
      probeTimeMachineExcluded(spec.mountPoint),
      probeHidden(spec.mountPoint),
    ],
    { concurrency: "unbounded" },
  );

  const state: VolumeState = {
    _tag: "Mounted",
    container,
    deviceIdentifier,
    ownedByUser,
    spotlightDisabled,
    metadataNeverIndexPresent,
    fseventsNoLogPresent,
    timeMachineExcluded,
    hidden,
  };
  return state;
});

const probeMountPoint = Effect.fn("BuildVolume.probeMountPoint")(function* (
  deviceIdentifier: string,
) {
  const raw = yield* diskutilJson(["info", "-plist", deviceIdentifier]);
  const info = yield* decodeDiskInfo(raw);
  return info.MountPoint;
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

const probeExistingVolume = Effect.fn("BuildVolume.probeExistingVolume")(function* (
  spec: VolumeSpec,
  container: string,
  deviceIdentifier: string,
) {
  const mountPoint = yield* probeMountPoint(deviceIdentifier);
  if (mountPoint === undefined || mountPoint.length === 0) {
    const unmounted: VolumeState = { _tag: "Unmounted", container, deviceIdentifier };
    return unmounted;
  }
  if (mountPoint !== spec.mountPoint) {
    return yield* Effect.fail(
      new ProbeError({
        message: `APFS volume '${spec.name}' (${deviceIdentifier}) is mounted at '${mountPoint}', expected '${spec.mountPoint}'`,
      }),
    );
  }
  return yield* probeMounted(spec, container, deviceIdentifier);
});

/**
 * Inspect the live APFS container and mount point to build a {@link VolumeState}.
 */
export const probe = Effect.fn("BuildVolume.probe")(function* (spec: VolumeSpec) {
  const container = yield* probeContainer();
  const apfsListRaw = yield* diskutilJson(["apfs", "list", "-plist", container]);
  const apfsList = yield* decodeApfsList(apfsListRaw);

  const match = apfsList.Containers.flatMap((entry) => entry.Volumes).find(
    (vol) => vol.Name === spec.name,
  );
  if (match === undefined) {
    const absent: VolumeState = { _tag: "Absent", container };
    return absent;
  }
  return yield* probeExistingVolume(spec, container, match.DeviceIdentifier);
});

/** Execute a single reconciliation step (elevating with `sudo` only when required). */
export const applyStep = Effect.fn("BuildVolume.applyStep")(function* (step: PlanStep) {
  yield* Match.valueTags(step, {
    CreateVolume: ({ container, format, name }) =>
      Subprocess.run(["sudo", "diskutil", "apfs", "addVolume", container, format, name]),
    MountVolume: ({ deviceIdentifier }) => Subprocess.run(["diskutil", "mount", deviceIdentifier]),
    ChownVolume: ({ mountPoint, owner }) =>
      Subprocess.run(["sudo", "chown", `${owner}:staff`, mountPoint]),
    DisableSpotlight: ({ mountPoint }) =>
      Subprocess.run(["sudo", "mdutil", "-i", "off", mountPoint]).pipe(
        Effect.andThen(Subprocess.run(["sudo", "mdutil", "-E", mountPoint])),
      ),
    WriteMetadataNeverIndex: ({ mountPoint }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        yield* fs.writeFileString(`${mountPoint}/.metadata_never_index`, "");
      }),
    DisableFseventsLog: ({ mountPoint }) =>
      Subprocess.run(["sudo", "mkdir", "-p", `${mountPoint}/.fseventsd`]).pipe(
        Effect.andThen(Subprocess.run(["sudo", "touch", `${mountPoint}/.fseventsd/no_log`])),
        Effect.andThen(Subprocess.run(["sudo", "chmod", "755", `${mountPoint}/.fseventsd`])),
      ),
    ExcludeTimeMachine: ({ mountPoint }) =>
      Subprocess.run(["sudo", "tmutil", "addexclusion", "-v", mountPoint]),
    HideVolume: ({ mountPoint }) => Subprocess.run(["chflags", "hidden", mountPoint]),
  });
});

const applySteps = (steps: readonly PlanStep[]) =>
  Effect.forEach(
    steps,
    (step) =>
      Console.log(`build-volume: ${formatStep(step)}`).pipe(Effect.andThen(applyStep(step))),
    { discard: true },
  );

const applyAndVerify = Effect.fn("BuildVolume.applyAndVerify")(function* (
  spec: VolumeSpec,
  initialState: VolumeState,
  steps: readonly PlanStep[],
) {
  yield* applySteps(steps);
  // An unmounted volume only planned `MountVolume`; re-probe now that it is
  // mounted and apply only the configuration steps that are actually drifted.
  const postFirstPass = yield* probe(spec);
  const afterMountSteps =
    initialState._tag === "Unmounted" && postFirstPass._tag === "Mounted"
      ? plan(spec, postFirstPass)
      : [];
  if (afterMountSteps.length > 0) {
    yield* applySteps(afterMountSteps);
  }
  const finalState = afterMountSteps.length > 0 ? yield* probe(spec) : postFirstPass;
  const remaining = plan(spec, finalState);
  if (remaining.length > 0) {
    yield* Effect.fail(new DriftError({ steps: remaining.map((step) => formatStep(step)) }));
  }
});

/** Reconcile the build volume to `spec`, or report planned steps under `dryRun`. */
export const ensure = Effect.fn("BuildVolume.ensure")(function* (
  spec: VolumeSpec,
  dryRun: boolean,
) {
  const initialState = yield* probe(spec);
  const steps = plan(spec, initialState);

  if (steps.length === 0) {
    yield* Console.log(`build-volume: ${spec.mountPoint} is up to date.`);
    return;
  }
  if (dryRun) {
    yield* Console.log(`build-volume: planned steps for ${spec.mountPoint}:`);
    yield* Effect.forEach(steps, (step) => Console.log(`  - ${formatStep(step)}`), {
      discard: true,
    });
    return;
  }
  yield* applyAndVerify(spec, initialState, steps);
});
