import * as Testing from "effected/bun/testing";
import { Effect, FileSystem } from "effect";
import { describe, expect } from "bun:test";
import { ensure, probe } from "#Volume";
import { makeSpec, respondWith, stateLayer, volumeSpawner } from "#VolumeFixture";

describe("build-volume live probe and ensure", () => {
  Testing.effect("probes Absent state when volume is not in APFS container", () =>
    Effect.gen(function* () {
      const fake = volumeSpawner((call) => respondWith({ container: "disk3", volumes: [] }, call));
      const mountPoint = yield* Testing.temporaryDirectory;
      const state = yield* probe(makeSpec("/Volumes/Build")).pipe(
        Effect.provide(fake.layer),
        Effect.provide(stateLayer(mountPoint)),
      );
      expect(state).toEqual({ _tag: "Absent", container: "disk3" });
    }),
  );

  Testing.effect("fails with ProbeError when APFSContainerReference is missing", () =>
    Effect.gen(function* () {
      const fake = volumeSpawner((call) => respondWith({}, call));
      const mountPoint = yield* Testing.temporaryDirectory;
      const err = yield* probe(makeSpec("/Volumes/Build")).pipe(
        Effect.provide(fake.layer),
        Effect.provide(stateLayer(mountPoint)),
        Effect.flip,
      );
      expect(err._tag).toBe("ProbeError");
    }),
  );

  Testing.effect("fails with ProbeError when volume is mounted at an unexpected mount point", () =>
    Effect.gen(function* () {
      const fake = volumeSpawner((call) =>
        respondWith(
          {
            container: "disk3",
            volumes: [{ DeviceIdentifier: "disk3s7", Name: "Build" }],
            mountPoint: "/Volumes/Build 1",
          },
          call,
        ),
      );
      const mountPoint = yield* Testing.temporaryDirectory;
      const err = yield* probe(makeSpec("/Volumes/Build")).pipe(
        Effect.provide(fake.layer),
        Effect.provide(stateLayer(mountPoint)),
        Effect.flip,
      );
      expect(err._tag).toBe("ProbeError");
    }),
  );

  Testing.effect("refuses configuration when creation mounts elsewhere", () =>
    Effect.gen(function* () {
      const mountPoint = yield* Testing.temporaryDirectory;
      let created = false;
      const fake = volumeSpawner((call) => {
        if (call.argv[3] === "addVolume") {
          created = true;
        }
        return respondWith(
          {
            container: "disk3",
            volumes: created ? [{ DeviceIdentifier: "disk3s7", Name: "Build" }] : [],
            mountPoint: `${mountPoint} 1`,
          },
          call,
        );
      });
      const err = yield* ensure(makeSpec(mountPoint), false).pipe(
        Effect.provide(fake.layer),
        Effect.provide(stateLayer(mountPoint)),
        Effect.flip,
      );
      expect(err._tag).toBe("ProbeError");
      const calls = fake.spawns;
      expect(
        calls.filter(({ command }) => command === "/usr/bin/sudo").map(({ args }) => args[0]),
      ).toEqual(["/usr/sbin/diskutil"]);
    }),
  );

  const device = { DeviceIdentifier: "disk3s7", Name: "Build" };
  const replacement = { ...device, DeviceIdentifier: "disk3s8" };
  const configured = {
    container: "disk3",
    owner: "builder",
    flags: "hidden",
    spotlight: "Indexing disabled.",
    timeMachine: "[Excluded]",
  };

  for (const automatic of [true, false]) {
    Testing.effect(
      `creates, configures and verifies with automatic mount = ${String(automatic)}`,
      () =>
        Effect.gen(function* () {
          const mountPoint = yield* Testing.temporaryDirectory;
          yield* Testing.writeFile(`${mountPoint}/.fseventsd/no_log`, "");
          const fs = yield* FileSystem.FileSystem;
          let created = false;
          let mounted = automatic;
          let owned = false;
          const fake = volumeSpawner((call) => {
            if (call.argv[3] === "addVolume") {
              created = true;
            }
            if (call.argv[1] === "metadata") {
              return fs
                .writeFileString(`${mountPoint}/.metadata_never_index`, "")
                .pipe(Effect.as({ stdout: "true" }));
            }
            if (call.argv[2] === "owner") {
              owned = true;
            }
            return respondWith(
              {
                ...configured,
                volumes: created ? [device] : [],
                ...(mounted ? { mountPoint } : {}),
                owner: owned ? "builder" : "root",
                onMount: () => {
                  mounted = true;
                },
              },
              call,
            );
          });
          yield* ensure(makeSpec(mountPoint), false).pipe(
            Effect.provide(fake.layer),
            Effect.provide(stateLayer(mountPoint)),
          );
          const calls = fake.spawns;
          expect(calls.filter(({ args }) => args[0] === "mount")).toHaveLength(automatic ? 0 : 1);
          expect(
            calls.filter(({ command }) => command === "/usr/bin/sudo").map(({ args }) => args[1]),
          ).toEqual(["apfs", "owner"]);
          expect(calls.filter(({ command }) => command === "swiftc")).toHaveLength(0);
          expect(yield* fs.exists(`${mountPoint}/.metadata_never_index`)).toBe(true);
        }),
    );
  }

  for (const scenario of [
    { label: "case-insensitive APFS", volumes: [device], format: "APFS" },
    { label: "missing filesystem metadata", volumes: [device], format: undefined },
    { label: "duplicate names", volumes: [device, replacement], format: "Case-sensitive APFS" },
  ]) {
    Testing.effect(`rejects ${scenario.label} before configuration`, () =>
      Effect.gen(function* () {
        const mountPoint = yield* Testing.temporaryDirectory;
        const fake = volumeSpawner((call) =>
          respondWith({ container: "disk3", ...scenario, mountPoint }, call),
        );
        const err = yield* ensure(makeSpec(mountPoint), false).pipe(
          Effect.provide(fake.layer),
          Effect.provide(stateLayer(mountPoint)),
          Effect.flip,
        );
        expect(err._tag).toBe("ProbeError");
        expect(fake.spawns.some(({ command }) => command === "/usr/bin/sudo")).toBe(false);
      }),
    );
  }

  Testing.effect("rejects a replacement device after mounting", () =>
    Effect.gen(function* () {
      const mountPoint = yield* Testing.temporaryDirectory;
      let mounted = false;
      const fake = volumeSpawner((call) =>
        respondWith(
          {
            container: "disk3",
            volumes: [mounted ? replacement : device],
            ...(mounted ? { mountPoint } : {}),
            onMount: () => {
              mounted = true;
            },
          },
          call,
        ),
      );
      const err = yield* ensure(makeSpec(mountPoint), false).pipe(
        Effect.provide(fake.layer),
        Effect.provide(stateLayer(mountPoint)),
        Effect.flip,
      );
      expect(err.message).toContain("identity changed");
      expect(fake.spawns.some(({ command }) => command === "/usr/bin/sudo")).toBe(false);
    }),
  );

  Testing.effect("refuses failed probes, ambiguous status and redirected markers before sudo", () =>
    Effect.gen(function* () {
      const mountPoint = yield* Testing.temporaryDirectory;
      const fs = yield* FileSystem.FileSystem;
      for (const failure of ["mdutil", "tmutil", "/usr/bin/stat", "unknown", "link"]) {
        if (failure === "link") {
          yield* fs.symlink(mountPoint, `${mountPoint}/.fseventsd`);
        }
        const fake = volumeSpawner((call) =>
          call.argv[0] === failure
            ? { exit: 1 }
            : respondWith(
                {
                  container: "disk3",
                  volumes: [{ DeviceIdentifier: "disk3s7", Name: "Build" }],
                  mountPoint,
                  ...(failure === "unknown" ? { spotlight: "Unavailable" } : {}),
                },
                call,
              ),
        );
        const error = yield* ensure(makeSpec(mountPoint), false).pipe(
          Effect.provide(fake.layer),
          Effect.provide(stateLayer(mountPoint)),
          Effect.flip,
        );
        expect(error._tag).toBe(
          failure === "unknown" || failure === "link" ? "ProbeError" : "CommandFailedError",
        );
        expect(fake.spawns.some(({ command }) => command === "/usr/bin/sudo")).toBe(false);
      }
    }),
  );

  Testing.effect("mounts an unmounted converged volume without invoking sudo", () =>
    Effect.gen(function* () {
      const mountPoint = yield* Testing.temporaryDirectory;
      yield* Testing.writeFile(`${mountPoint}/.metadata_never_index`, "");
      yield* Testing.writeFile(`${mountPoint}/.fseventsd/no_log`, "");

      let mounted = false;
      const fake = volumeSpawner((call) =>
        respondWith(
          {
            container: "disk3",
            volumes: [{ DeviceIdentifier: "disk3s7", Name: "Build" }],
            ...(mounted ? { mountPoint } : {}),
            owner: "builder",
            flags: "hidden",
            spotlight: "Indexing and searching disabled.\n",
            timeMachine: "[Excluded]\n",
            onMount: () => {
              mounted = true;
            },
          },
          call,
        ),
      );

      yield* ensure(makeSpec(mountPoint), false).pipe(
        Effect.provide(fake.layer),
        Effect.provide(stateLayer(mountPoint)),
      );
      const calls = fake.spawns;
      expect(
        calls.some(({ command, args }) => command === "/usr/sbin/diskutil" && args[0] === "mount"),
      ).toBe(true);
      expect(calls.some(({ command }) => command === "/usr/bin/sudo")).toBe(false);
    }),
  );

  Testing.effect("dry-run reports planned steps without invoking any mutating commands", () =>
    Effect.gen(function* () {
      const fake = volumeSpawner((call) => respondWith({ container: "disk3", volumes: [] }, call));
      const mountPoint = yield* Testing.temporaryDirectory;
      yield* ensure(makeSpec("/Volumes/Build"), true).pipe(
        Effect.provide(fake.layer),
        Effect.provide(stateLayer(mountPoint)),
      );
      const calls = fake.spawns;
      expect(calls.some(({ command }) => command === "/usr/bin/sudo")).toBe(false);
    }),
  );
});
