import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, PlatformError } from "effect";
import { applyStep, bootstrap, ensure, probe } from "#Volume";
import { makeSpec, respondWith, stateLayer, uuid, volumeSpawner } from "#VolumeFixture";
import { expect } from "bun:test";
import { plan } from "#Plan";

const device = { DeviceIdentifier: "disk3s7", Name: "Build", APFSVolumeUUID: uuid };
const replacement = { ...device, APFSVolumeUUID: "256EA91C-CC44-40FC-906C-FFA9E72A6C76" };
const configured = {
  container: "disk3",
  volumes: [device],
  owner: "builder",
  flags: "hidden",
  spotlight: "Indexing disabled.",
  timeMachine: "[Excluded]",
};

const restricted = Effect.gen(function* () {
  const mountPoint = yield* Testing.temporaryDirectory;
  const directory = `${mountPoint}/.fseventsd`;
  yield* Testing.writeFile(`${mountPoint}/.metadata_never_index`, "");
  yield* Testing.writeFile(`${directory}/other`, "");
  const deny = Effect.updateService(FileSystem.FileSystem, (fs) => ({
    ...fs,
    lstat: (path: string) =>
      path === `${directory}/no_log`
        ? Effect.fail(
            PlatformError.systemError({
              _tag: "PermissionDenied",
              module: "FileSystem",
              method: "lstat",
            }),
          )
        : fs.lstat(path),
  }));
  return { mountPoint, deny, spec: makeSpec(mountPoint) };
});

Testing.effect(
  "status and dry run never elevate and a converged restricted marker never prompts",
  () =>
    Effect.gen(function* () {
      const { mountPoint, deny, spec } = yield* restricted;
      const fake = volumeSpawner((call) => respondWith({ ...configured, mountPoint }, call));
      for (const check of [probe(spec).pipe(Effect.asVoid), ensure(spec, true)]) {
        const error = yield* check.pipe(
          deny,
          Effect.provide(fake.layer),
          Effect.provide(stateLayer(mountPoint)),
          Effect.flip,
        );
        expect(error._tag).toBe("PlatformError");
      }
      expect(fake.spawns.some(({ command }) => command === "/usr/bin/sudo")).toBe(false);
      yield* ensure(spec, false).pipe(
        deny,
        Effect.provide(fake.layer),
        Effect.provide(stateLayer(mountPoint)),
      );
      const elevated = fake.spawns.filter(({ command }) => command === "/usr/bin/sudo");
      expect(elevated).toHaveLength(1);
      expect(elevated[0]?.args[0]).toBe("-n");
      expect(elevated[0]?.args[2]).toBe("inspect");
      expect(elevated[0]?.options.detached).toBe(false);
    }),
);

for (const response of [
  { exit: 1 },
  { stdout: "unknown" },
  { stdout: '"false"' },
  { stdout: "" },
]) {
  Testing.effect(`restricted probe fails closed for ${JSON.stringify(response)}`, () =>
    Effect.gen(function* () {
      const { mountPoint, deny, spec } = yield* restricted;
      const fake = volumeSpawner((call) =>
        call.argv[0] === "/usr/bin/sudo"
          ? response
          : respondWith({ ...configured, mountPoint }, call),
      );
      const error = yield* ensure(spec, false).pipe(
        deny,
        Effect.provide(fake.layer),
        Effect.provide(stateLayer(mountPoint)),
        Effect.flip,
      );
      expect(error._tag).toBe("exit" in response ? "UnverifiedMarker" : "SchemaError");
      expect(
        fake.spawns.filter(({ command }) => command === "/usr/bin/sudo").map(({ args }) => args[2]),
      ).toEqual(["inspect"]);
    }),
  );
}

Testing.effect("creates only a verified missing restricted marker and never chmods", () =>
  Effect.gen(function* () {
    const { mountPoint, deny, spec } = yield* restricted;
    let present = false;
    const fake = volumeSpawner((call) => {
      if (call.argv[2] === "events") {
        present = true;
      }
      return call.argv[3] === "inspect"
        ? { stdout: JSON.stringify(present) }
        : respondWith({ ...configured, mountPoint }, call);
    });
    yield* ensure(spec, false).pipe(
      deny,
      Effect.provide(fake.layer),
      Effect.provide(stateLayer(mountPoint)),
    );
    const calls = fake.spawns.filter(({ command }) => command === "/usr/bin/sudo");
    expect(calls.map(({ args }) => (args[0] === "-n" ? args[2] : args[1]))).toEqual([
      "inspect",
      "events",
      "inspect",
    ]);
    expect(calls[0]?.args.at(-1)).toBe(calls[1]?.args.at(-1));
  }),
);

for (const boundary of ["mount", "path", "digest"]) {
  Testing.effect(
    `rejects a reused device with a different UUID before elevated inspection at ${boundary}`,
    () =>
      Effect.gen(function* () {
        const { mountPoint, deny, spec } = yield* restricted;
        let mounted = boundary !== "mount";
        let swapped = false;
        const fake = volumeSpawner((call) => {
          if (
            (boundary === "digest" && call.argv[0] === "/usr/bin/shasum") ||
            (boundary === "path" && call.argv[3] === mountPoint)
          ) {
            swapped = true;
          }
          return respondWith(
            {
              ...configured,
              volumes: [swapped ? replacement : device],
              ...(mounted ? { mountPoint } : {}),
              onMount: () => {
                mounted = true;
                swapped = true;
              },
            },
            call,
          );
        });
        const error = yield* ensure(spec, false).pipe(
          deny,
          Effect.provide(fake.layer),
          Effect.provide(stateLayer(mountPoint)),
          Effect.flip,
        );
        expect(error.message).toContain("identity changed");
        expect(fake.spawns.some(({ command }) => command === "/usr/bin/sudo")).toBe(false);
      }),
  );
}

Testing.effect("stops between configuration commands if the UUID changes", () =>
  Effect.gen(function* () {
    const mountPoint = yield* Testing.temporaryDirectory;
    let swapped = false;
    const fake = volumeSpawner((call) => {
      if (call.argv[2] === "disable") {
        swapped = true;
      }
      return respondWith(
        {
          ...configured,
          mountPoint,
          spotlight: "Indexing enabled.",
          volumes: [swapped ? replacement : device],
        },
        call,
      );
    });
    const error = yield* ensure(makeSpec(mountPoint), false).pipe(
      Effect.provide(fake.layer),
      Effect.provide(stateLayer(mountPoint)),
      Effect.flip,
    );
    expect(error.message).toContain("identity changed");
    expect(
      fake.spawns.filter(({ command }) => command === "/usr/bin/sudo").map(({ args }) => args[1]),
    ).toEqual(["disable"]);
  }),
);

for (const drift of [false, true]) {
  Testing.effect(
    `bootstrap without credentials defers only the restricted read, drift=${String(drift)}`,
    () =>
      Effect.gen(function* () {
        const { mountPoint, deny, spec } = yield* restricted;
        const fake = volumeSpawner((call) =>
          call.argv[0] === "/usr/bin/sudo"
            ? { exit: 1 }
            : respondWith({ ...configured, mountPoint, owner: drift ? "root" : "builder" }, call),
        );
        const result = yield* bootstrap(spec).pipe(
          deny,
          Effect.provide(fake.layer),
          Effect.provide(stateLayer(mountPoint)),
          Effect.result,
        );
        expect(result._tag).toBe(drift ? "Failure" : "Success");
        expect(
          fake.spawns
            .filter(({ command }) => command === "/usr/bin/sudo")
            .map(({ args }) => args[0]),
        ).toEqual(["-n", "-n"]);
      }),
  );
}

for (const target of ["/private/var", "binary", "checksum"]) {
  Testing.effect(`untrusted helper ${target} stops before sudo`, () =>
    Effect.gen(function* () {
      const { mountPoint, deny, spec } = yield* restricted;
      const fake = volumeSpawner((call) => {
        if (
          (target === "checksum" && call.argv[0] === "/usr/bin/shasum") ||
          (call.argv[0] === "/usr/bin/stat" &&
            (call.argv[3] === target ||
              (target === "binary" &&
                call.argv[3]?.startsWith("/private/var/db/universe-") === true)))
        ) {
          return { stdout: "501:755:Regular File" };
        }
        return respondWith({ ...configured, mountPoint }, call);
      });
      const error = yield* ensure(spec, false).pipe(
        deny,
        Effect.provide(fake.layer),
        Effect.provide(stateLayer(mountPoint)),
        Effect.flip,
      );
      expect(error._tag).toBe("ProbeError");
      expect(fake.spawns.some(({ command }) => command === "/usr/bin/sudo")).toBe(false);
    }),
  );
}

Testing.effect("applyStep supports planned steps and rejects a replaced mount", () =>
  Effect.gen(function* () {
    const mountPoint = yield* Testing.temporaryDirectory;
    const spec = makeSpec(mountPoint);
    let selected = device;
    const fake = volumeSpawner((call) =>
      respondWith({ ...configured, mountPoint, volumes: [selected], owner: "root" }, call),
    );
    const state = yield* probe(spec).pipe(
      Effect.provide(fake.layer),
      Effect.provide(stateLayer(mountPoint)),
    );
    const [step] = plan(spec, state);
    expect(step?._tag).toBe("ChownVolume");
    if (step !== undefined) {
      const run = applyStep(step).pipe(
        Effect.provide(fake.layer),
        Effect.provide(stateLayer(mountPoint)),
      );
      yield* run;
      selected = replacement;
      expect((yield* Effect.flip(run)).message).toContain("identity changed");
      expect(fake.spawns.filter(({ command }) => command === "/usr/bin/sudo")).toHaveLength(1);
    }
  }),
);
