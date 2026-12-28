import * as Testing from "effected/bun/testing";
import { Effect, Option, Path, Schema } from "effect";
import { Runtimes, available, developerDir, plan, readState, setup } from "#Xcode";
import { describe, expect, test } from "bun:test";
import { ScriptedSpawner } from "effected/commands/ScriptedSpawner";
import type { State } from "#Xcode";

const ready: State = {
  selected: Option.some(developerDir),
  licensed: true,
  launched: true,
  platforms: new Set(["iOS"]),
};

describe("plan", () => {
  test("orders exactly the missing actions across all probe outcomes", () => {
    const commands = [
      ["sudo", "xcode-select", "--switch", developerDir],
      ["sudo", "xcodebuild", "-license", "accept"],
      ["sudo", "xcodebuild", "-runFirstLaunch"],
      ["xcodebuild", "-downloadPlatform", "iOS"],
    ] as const;
    for (const selected of [Option.none<string>(), Option.some("/other"), ready.selected]) {
      for (const licensed of [false, true]) {
        for (const launched of [false, true]) {
          for (const installed of [false, true]) {
            const platforms = new Set(installed ? ["macOS", "iOS"] : ["macOS"]);
            const done = [selected === ready.selected, licensed, launched, installed];
            expect(plan({ selected, licensed, launched, platforms })).toEqual(
              commands.filter((_command, index) => done[index] === false),
            );
          }
        }
      }
    }
  });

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
      const spawner = ScriptedSpawner.make((command) => {
        if (command === "xcode-select") {
          return { stdout: `${developerDir}\n` };
        }
        if (command === "xcrun") {
          return { stdout: JSON.stringify({ runtimes: [{ platform: "iOS", isAvailable: true }] }) };
        }
        return {};
      });

      const state = yield* readState.pipe(Effect.provide(spawner.layer));

      expect(state).toEqual(ready);
    }),
  );

  Testing.effect("falls back to unset/false/empty on CommandFailedError", () =>
    Effect.gen(function* () {
      const spawner = ScriptedSpawner.make(() => ({ exit: 1 }));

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
  Testing.effect("uses the system selection for the switch and subsequent download", () =>
    Effect.gen(function* () {
      const dir = yield* Testing.temporaryDirectory;
      const spawner = ScriptedSpawner.make((command) => {
        if (command === "xcode-select") {
          return { stdout: "/Library/Developer/CommandLineTools\n" };
        }
        return command === "xcrun" ? { stdout: '{"runtimes":[]}' } : {};
      });

      yield* setup(dir).pipe(Effect.provide(spawner.layer));

      const calls = spawner.spawns;
      expect(calls.slice(-2).map(({ command, args }) => args.toSpliced(0, 0, command))).toEqual([
        ["sudo", "xcode-select", "--switch", developerDir],
        ["xcodebuild", "-downloadPlatform", "iOS"],
      ]);
      for (const { command, args, options } of calls) {
        const probe =
          command === "xcrun" || args[0] === "-license" || args[0] === "-checkFirstLaunchStatus";
        expect(options.env).toStrictEqual({ DEVELOPER_DIR: probe ? developerDir : undefined });
      }
    }),
  );

  Testing.effect("short-circuits without spawning when Xcode.app is missing", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const spawner = ScriptedSpawner.make(() => ({}));

      yield* setup(path.join(dir, "Xcode.app")).pipe(Effect.provide(spawner.layer));

      expect(spawner.spawns).toEqual([]);
    }),
  );
});
