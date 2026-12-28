import type { ApfsVolume, VolumeSpec } from "#Schema";
import type { Effect, PlatformError } from "effect";
import { digest, installed } from "#Helper";
import { ConfigProvider } from "effect";
import type { ScriptResult } from "effected/commands/ScriptedSpawner";
import { ScriptedSpawner } from "effected/commands/ScriptedSpawner";

export const stateLayer = (
  directory: string,
): ReturnType<typeof ConfigProvider.layer<never, never>> =>
  ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: directory, XDG_STATE_HOME: directory }));

export const uuid = "7E816581-271C-4FAB-9B42-E9FB24FA517C";

export const makeSpec = (mountPoint: string): VolumeSpec => ({
  name: "Build",
  mountPoint,
  caseSensitive: true,
  disableFseventsLog: true,
  hidden: true,
  owner: "builder",
});

type FakeVolumeConfig = {
  readonly container?: string;
  readonly volumes?: readonly ApfsVolume[];
  readonly mountPoint?: string;
  readonly format?: string | undefined;
  readonly owner?: string;
  readonly flags?: string;
  readonly spotlight?: string;
  readonly timeMachine?: string;
  readonly onMount?: () => void;
};

const respondDiskutil = (
  handlers: FakeVolumeConfig,
  argv: readonly [string, ...string[]],
): ScriptResult => {
  const [, arg1, arg2, arg3] = argv;
  if (arg1 === "info" && arg3 === "/System/Volumes/Data") {
    return {
      stdout: JSON.stringify(
        handlers.container === undefined ? {} : { APFSContainerReference: handlers.container },
      ),
    };
  }
  if (arg1 === "apfs" && arg2 === "list") {
    return {
      stdout: JSON.stringify({
        Containers: [
          {
            Volumes: handlers.volumes?.map((volume) => ({ APFSVolumeUUID: uuid, ...volume })) ?? [],
          },
        ],
      }),
    };
  }
  if (arg1 === "info") {
    return {
      stdout: JSON.stringify({
        APFSContainerReference: handlers.container,
        DeviceIdentifier: handlers.volumes?.[0]?.DeviceIdentifier,
        VolumeUUID: handlers.volumes?.[0]?.APFSVolumeUUID ?? uuid,
        MountPoint: handlers.mountPoint,
        FilesystemName: "format" in handlers ? handlers.format : "Case-sensitive APFS",
      }),
    };
  }
  if (arg1 === "mount") {
    handlers.onMount?.();
  }
  return { exit: 0 };
};

const privileged = (call: SpawnRecord): ScriptResult => {
  const [cmd, , arg2] = call.argv;
  if (
    cmd === "/usr/bin/sudo" &&
    call.argv[1] === "/usr/sbin/diskutil" &&
    call.argv[3] === "addVolume"
  ) {
    return { exit: 0 };
  }
  if (
    cmd === "/usr/bin/sudo" &&
    call.argv[1] === installed &&
    ["owner", "events", "disable", "erase", "exclude"].includes(arg2 ?? "")
  ) {
    return { stdout: "true" };
  }
  if (
    cmd === "/usr/bin/sudo" &&
    call.argv[1] === "-n" &&
    arg2 === installed &&
    call.argv[3] === "inspect"
  ) {
    return { stdout: "true" };
  }
  return { exit: 127 };
};

const service = (handlers: FakeVolumeConfig, call: SpawnRecord): ScriptResult => {
  const [cmd, , arg2] = call.argv;
  if (cmd === "/usr/bin/stat") {
    return {
      stdout: arg2 === "%Su" ? `${handlers.owner ?? "root"}\n` : `${handlers.flags ?? "-"}\n`,
    };
  }
  if (cmd === "/usr/bin/sudo") {
    return privileged(call);
  }
  const output: Readonly<Record<string, string>> = {
    mdutil: handlers.spotlight ?? "Indexing enabled.\n",
    tmutil: handlers.timeMachine ?? "[Included]\n",
  };
  const stdout = output[cmd];
  return stdout === undefined ? { exit: 127 } : { stdout };
};

export const respondWith = (handlers: FakeVolumeConfig, call: SpawnRecord): ScriptResult => {
  const [cmd, , arg2] = call.argv;
  if (cmd === "/usr/bin/plutil") {
    return { stdout: call.stdin ?? "" };
  }
  if (cmd === "/usr/sbin/diskutil") {
    return respondDiskutil(handlers, call.argv);
  }
  if (cmd === "/usr/bin/stat" && arg2 === "%u:%Lp:%HT") {
    return { stdout: call.argv[3] === installed ? "0:555:Regular File" : "0:755:Directory" };
  }
  if (cmd === "/usr/bin/shasum" && call.argv[3] === installed) {
    return { stdout: `${digest}  ${installed}\n` };
  }
  return service(handlers, call);
};

type SpawnRecord = { readonly argv: readonly [string, ...string[]]; readonly stdin?: string };
export const volumeSpawner = (
  respond: (
    call: SpawnRecord,
  ) => ScriptResult | Effect.Effect<ScriptResult, PlatformError.PlatformError>,
): ScriptedSpawner =>
  ScriptedSpawner.make(
    (command, args, record) =>
      respond({
        argv: [command, ...args],
        ...(record.stdin === undefined ? {} : { stdin: record.stdin }),
      }),
    { pipelines: true },
  );
