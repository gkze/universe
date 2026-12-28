import * as Testing from "effected/bun/testing";
import { makeSpec, respondWith, stateLayer, uuid, volumeSpawner } from "#VolumeFixture";
import { Effect } from "effect";
import { ensure } from "#Volume";
import { expect } from "bun:test";

const device = { DeviceIdentifier: "disk3s7", Name: "Build", APFSVolumeUUID: uuid };
const unrelated = {
  DeviceIdentifier: "disk3s8",
  Name: "Other",
  APFSVolumeUUID: "256EA91C-CC44-40FC-906C-FFA9E72A6C76",
};

for (const scenario of ["success", "reused", "interrupted", "duplicates"]) {
  Testing.effect(`identifies creation from inventory and guards retries: ${scenario}`, () =>
    Effect.gen(function* () {
      const mountPoint = yield* Testing.temporaryDirectory;
      const state = yield* Testing.temporaryDirectory;
      yield* Testing.writeFile(`${mountPoint}/.metadata_never_index`, "");
      yield* Testing.writeFile(`${mountPoint}/.fseventsd/no_log`, "");
      const before = scenario === "reused" ? [{ ...device, Name: "Old" }] : [];
      const after =
        scenario === "duplicates" ? [device, { ...unrelated, Name: "Build" }] : [device, unrelated];
      let volumes: readonly (typeof device)[] = before;
      const fake = volumeSpawner((call) => {
        if (call.argv[3] === "addVolume") {
          volumes = after;
          return scenario === "interrupted" ? { exit: 1 } : { stdout: "Opération terminée" };
        }
        return respondWith(
          {
            container: "disk3",
            mountPoint,
            volumes,
            owner: "builder",
            flags: "hidden",
            spotlight: "Indexing disabled.",
            timeMachine: "[Excluded]",
          },
          call,
        );
      });
      const run = ensure(makeSpec(mountPoint), false).pipe(
        Effect.provide(fake.layer),
        Effect.provide(stateLayer(state)),
      );
      const first = yield* Effect.result(run);
      expect(first._tag).toBe(scenario === "success" ? "Success" : "Failure");
      volumes = [{ ...device, APFSVolumeUUID: unrelated.APFSVolumeUUID }];
      const error = yield* Effect.flip(run);
      expect(error.message).toContain(
        scenario === "success" ? "identity changed" : "Creation unconfirmed",
      );
      expect(fake.spawns.filter(({ command }) => command === "/usr/bin/sudo")).toHaveLength(1);
    }),
  );
}
