import * as Testing from "@universe/effect-bun/Testing";
import { Effect, Option, Path, Schema } from "effect";
import { Runtimes, available, developerDir, plan, readState, setup } from "#xcode";
import { describe, expect, test } from "bun:test";
import type { State } from "#xcode";

const ready: State = {
  selected: Option.some(developerDir),
  licensed: true,
  launched: true,
  platforms: new Set(["iOS"]),
};

describe("plan", () => {
  test("does nothing once Xcode is set up", () => {
    expect(plan(ready)).toEqual([]);
  });

  test("runs every step on a fresh install, where the Command Line Tools are selected", () => {
    expect(
      plan({
        selected: Option.some("/Library/Developer/CommandLineTools"),
        licensed: false,
        launched: false,
        platforms: new Set(),
      }),
    ).toEqual([
      ["sudo", "xcode-select", "--switch", developerDir],
      ["sudo", "xcodebuild", "-license", "accept"],
      ["sudo", "xcodebuild", "-runFirstLaunch"],
      ["xcodebuild", "-downloadPlatform", "iOS"],
    ]);
  });

  test("selects Xcode when no developer directory is selected", () => {
    expect(plan({ ...ready, selected: Option.none() })).toEqual([
      ["sudo", "xcode-select", "--switch", developerDir],
    ]);
  });

  test("runs only the steps not yet done", () => {
    expect(plan({ ...ready, licensed: false, platforms: new Set(["macOS"]) })).toEqual([
      ["sudo", "xcodebuild", "-license", "accept"],
      ["xcodebuild", "-downloadPlatform", "iOS"],
    ]);
  });
});

describe("available", () => {
  test("lists the platforms with an available runtime", () => {
    expect(
      available({
        runtimes: [
          { platform: "iOS", isAvailable: true },
          { platform: "watchOS", isAvailable: false },
        ],
      }),
    ).toEqual(new Set(["iOS"]));
  });

  test("is empty with no runtimes", () => {
    expect(available({ runtimes: [] })).toEqual(new Set());
  });
});

describe("Runtimes", () => {
  const listing = JSON.stringify({
    runtimes: [{ platform: "iOS", isAvailable: true, version: "27.2" }],
  });

  Testing.effect("decodes simctl's JSON, ignoring the fields it doesn't read", () =>
    Effect.gen(function* () {
      expect(yield* Schema.decodeUnknownEffect(Runtimes)(listing)).toEqual({
        runtimes: [{ platform: "iOS", isAvailable: true }],
      });
    }),
  );
});

describe("readState", () => {
  Testing.effect("reads all probes when commands succeed", () =>
    Effect.gen(function* () {
      const spawner = yield* Testing.fakeSpawner(({ argv }) => {
        if (argv[0] === "xcode-select") {
          return { stdout: `${developerDir}\n` };
        }
        if (argv[0] === "xcrun") {
          return { stdout: JSON.stringify({ runtimes: [{ platform: "iOS", isAvailable: true }] }) };
        }
        return {};
      });

      const state = yield* readState.pipe(Effect.provide(spawner.layer));

      expect(state).toEqual(ready);
    }),
  );

  Testing.effect("falls back to unset/false/empty on ExitError", () =>
    Effect.gen(function* () {
      const spawner = yield* Testing.fakeSpawner(() => ({ exitCode: 1 }));

      const state = yield* readState.pipe(Effect.provide(spawner.layer));

      expect(state).toEqual({
        selected: Option.none(),
        licensed: false,
        launched: false,
        platforms: new Set(),
      });
    }),
  );
});

describe("setup", () => {
  Testing.effect("short-circuits without spawning when Xcode.app is missing", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const spawner = yield* Testing.fakeSpawner(() => ({}));

      yield* setup(path.join(dir, "Xcode.app")).pipe(Effect.provide(spawner.layer));

      expect(yield* spawner.calls).toEqual([]);
    }),
  );
});
