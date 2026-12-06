import * as Testing from "@universe/effect-bun/Testing";
import { Effect, Option, Schema } from "effect";
import { Runtimes, available, developerDir, plan } from "#xcode";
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
    Schema.decodeUnknownEffect(Runtimes)(listing).pipe(
      Effect.tap((decoded) =>
        Effect.sync(() => {
          expect(decoded).toEqual({ runtimes: [{ platform: "iOS", isAvailable: true }] });
        }),
      ),
      Effect.asVoid,
    ),
  );
});
