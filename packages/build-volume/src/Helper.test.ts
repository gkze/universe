import * as Testing from "effected/bun/testing";
import { Effect, FileSystem } from "effect";
import { expect, it } from "bun:test";
import { installHelper, installed } from "#Helper";
import { respondWith, volumeSpawner } from "#VolumeFixture";

Testing.effect("provisioning verifies the installed digest without compiling or elevating", () =>
  Effect.gen(function* () {
    const fake = volumeSpawner((call) => respondWith({}, call));
    yield* installHelper.pipe(
      Effect.updateService(FileSystem.FileSystem, (fs) => ({
        ...fs,
        exists: (path: string) => Effect.succeed(path === installed),
      })),
      Effect.provide(fake.layer),
    );
    const calls = fake.spawns;
    expect(calls.at(-1)?.command).toBe("/usr/bin/shasum");
    expect(calls.at(-1)?.args).toEqual(["-a", "256", installed]);
    expect(calls.some(({ command }) => command === "swiftc" || command === "/usr/bin/sudo")).toBe(
      false,
    );
  }),
);

Testing.effect("a mismatching compiler output cannot reach privileged installation", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const fake = volumeSpawner((call) => {
      const output = call.argv.at(-1);
      if (call.argv[0] === "swiftc" && output !== undefined) {
        return fs.writeFileString(output, "unapproved").pipe(Effect.as({ exit: 0 }));
      }
      return respondWith({}, call);
    });
    const failure = yield* installHelper.pipe(
      Effect.updateService(FileSystem.FileSystem, (service) => ({
        ...service,
        exists: () => Effect.succeed(false),
      })),
      Effect.provide(fake.layer),
      Effect.flip,
    );
    expect(failure.message).toContain("SHA-256");
    expect(fake.spawns.some(({ command }) => command === "/usr/bin/sudo")).toBe(false);
  }),
);

it("rejects unknown elevated commands in the test fixture", () => {
  const status = respondWith({}, { argv: ["/usr/bin/sudo", installed, "unknown"] });
  expect(status).toEqual({ exit: 127 });
});
