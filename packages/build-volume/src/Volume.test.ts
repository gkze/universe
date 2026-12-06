import * as Testing from "@universe/effect-bun/Testing";
import { describe, expect } from "bun:test";
import { ensure, probe } from "#Volume";
import { Effect } from "effect";
import type { VolumeSpec } from "#Schema";

const makeSpec = (mountPoint: string): VolumeSpec => ({
  name: "Build",
  mountPoint,
  caseSensitive: true,
  disableFseventsLog: true,
  hidden: true,
  owner: "builder",
});

type FakeVolumeConfig = {
  readonly container?: string;
  readonly volumes?: readonly { readonly DeviceIdentifier: string; readonly Name?: string }[];
  readonly mountPoint?: string;
  readonly owner?: string;
  readonly flags?: string;
  readonly spotlight?: string;
  readonly timeMachine?: string;
  readonly onMount?: () => void;
};

const respondDiskutil = (
  handlers: FakeVolumeConfig,
  argv: readonly [string, ...string[]],
): Testing.SpawnResponse => {
  const [, arg1, arg2, arg3] = argv;
  if (arg1 === "info" && arg3 === "/System/Volumes/Data") {
    return {
      stdout: JSON.stringify(
        handlers.container === undefined ? {} : { APFSContainerReference: handlers.container },
      ),
    };
  }
  if (arg1 === "apfs" && arg2 === "list") {
    return { stdout: JSON.stringify({ Containers: [{ Volumes: handlers.volumes ?? [] }] }) };
  }
  if (arg1 === "info") {
    return {
      stdout: JSON.stringify(
        handlers.mountPoint === undefined ? {} : { MountPoint: handlers.mountPoint },
      ),
    };
  }
  if (arg1 === "mount") {
    handlers.onMount?.();
  }
  return { exitCode: 0 };
};

const respondWith = (
  handlers: FakeVolumeConfig,
  call: Testing.SpawnCall,
): Testing.SpawnResponse => {
  const [cmd, , arg2] = call.argv;
  if (cmd === "plutil") {
    return { stdout: call.stdin ?? "" };
  }
  if (cmd === "diskutil") {
    return respondDiskutil(handlers, call.argv);
  }
  if (cmd === "/usr/bin/stat") {
    return {
      stdout: arg2 === "%Su" ? `${handlers.owner ?? "root"}\n` : `${handlers.flags ?? "-"}\n`,
    };
  }
  if (cmd === "mdutil") {
    return { stdout: handlers.spotlight ?? "Indexing enabled.\n" };
  }
  if (cmd === "tmutil") {
    return { stdout: handlers.timeMachine ?? "[Included]\n" };
  }
  return { exitCode: 0 };
};

describe("build-volume live probe and ensure", () => {
  Testing.effect("probes Absent state when volume is not in APFS container", () =>
    Effect.gen(function* () {
      const fake = yield* Testing.fakeSpawner((call) =>
        respondWith({ container: "disk3", volumes: [] }, call),
      );
      const state = yield* probe(makeSpec("/Volumes/Build")).pipe(Effect.provide(fake.layer));
      expect(state).toEqual({ _tag: "Absent", container: "disk3" });
    }),
  );

  Testing.effect("fails with ProbeError when APFSContainerReference is missing", () =>
    Effect.gen(function* () {
      const fake = yield* Testing.fakeSpawner((call) => respondWith({}, call));
      const err = yield* probe(makeSpec("/Volumes/Build")).pipe(
        Effect.provide(fake.layer),
        Effect.flip,
      );
      expect(err._tag).toBe("ProbeError");
    }),
  );

  Testing.effect("fails with ProbeError when volume is mounted at an unexpected mount point", () =>
    Effect.gen(function* () {
      const fake = yield* Testing.fakeSpawner((call) =>
        respondWith(
          {
            container: "disk3",
            volumes: [{ DeviceIdentifier: "disk3s7", Name: "Build" }],
            mountPoint: "/Volumes/Build 1",
          },
          call,
        ),
      );
      const err = yield* probe(makeSpec("/Volumes/Build")).pipe(
        Effect.provide(fake.layer),
        Effect.flip,
      );
      expect(err._tag).toBe("ProbeError");
    }),
  );

  Testing.effect("mounts an unmounted converged volume without invoking sudo", () =>
    Effect.gen(function* () {
      const mountPoint = yield* Testing.temporaryDirectory;
      yield* Testing.writeFile(`${mountPoint}/.metadata_never_index`, "");
      yield* Testing.writeFile(`${mountPoint}/.fseventsd/no_log`, "");

      let mounted = false;
      const fake = yield* Testing.fakeSpawner((call) =>
        respondWith(
          {
            container: "disk3",
            volumes: [{ DeviceIdentifier: "disk3s7", Name: "Build" }],
            ...(mounted ? { mountPoint } : {}),
            owner: "builder",
            flags: "hidden",
            spotlight: "Indexing disabled.\n",
            timeMachine: "[Excluded]\n",
            onMount: () => {
              mounted = true;
            },
          },
          call,
        ),
      );

      yield* ensure(makeSpec(mountPoint), false).pipe(Effect.provide(fake.layer));
      const calls = yield* fake.calls;
      expect(calls.some((call) => call.argv[0] === "diskutil" && call.argv[1] === "mount")).toBe(
        true,
      );
      expect(calls.some((call) => call.argv[0] === "sudo")).toBe(false);
    }),
  );

  Testing.effect("dry-run reports planned steps without invoking any mutating commands", () =>
    Effect.gen(function* () {
      const fake = yield* Testing.fakeSpawner((call) =>
        respondWith({ container: "disk3", volumes: [] }, call),
      );
      yield* ensure(makeSpec("/Volumes/Build"), true).pipe(Effect.provide(fake.layer));
      const calls = yield* fake.calls;
      expect(calls.some((call) => call.argv[0] === "sudo")).toBe(false);
    }),
  );
});
