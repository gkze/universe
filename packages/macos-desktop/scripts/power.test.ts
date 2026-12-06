import * as Testing from "@universe/effect-bun/Testing";
import { apply, desired, parseCustom, plan } from "#power";
import { describe, expect, test } from "bun:test";
import { Effect } from "effect";

const sample = [
  "Battery Power:",
  " Sleep On Power Button 1",
  " powermode            0",
  " powernap             1",
  " displaysleep         2",
  "AC Power:",
  " Sleep On Power Button 1",
  " powermode            0",
  " powernap             1",
  " displaysleep         10",
].join("\n");

describe("parseCustom", () => {
  test("parses Battery Power and AC Power sections", () => {
    expect(parseCustom(sample)).toEqual({
      battery: {
        "Sleep On Power Button": "1",
        powermode: "0",
        powernap: "1",
        displaysleep: "2",
      },
      ac: {
        "Sleep On Power Button": "1",
        powermode: "0",
        powernap: "1",
        displaysleep: "10",
      },
    });
  });

  test("handles desktop Macs with only AC Power", () => {
    expect(parseCustom("AC Power:\n powermode 0\n")).toEqual({
      ac: { powermode: "0" },
    });
  });

  test("ignores unknown power sections such as UPS Power", () => {
    const withUps = [
      "Battery Power:",
      " powermode 1",
      "UPS Power:",
      " powermode 0",
      " haltlevel 5",
      "AC Power:",
      " powernap 1",
    ].join("\n");
    expect(parseCustom(withUps)).toEqual({
      battery: { powermode: "1" },
      ac: { powernap: "1" },
    });
  });
});

describe("plan", () => {
  test("does nothing when all desired battery settings already match", () => {
    expect(plan({ battery: { powermode: "1", powernap: "0" } }, desired)).toEqual([]);
  });

  test("emits a single pmset -b command for differing battery keys", () => {
    expect(plan(parseCustom(sample), desired)).toEqual([
      ["pmset", "-b", "powermode", "1", "powernap", "0"],
    ]);
  });

  test("emits only the keys that differ", () => {
    expect(plan({ battery: { powermode: "1", powernap: "1" } }, desired)).toEqual([
      ["pmset", "-b", "powernap", "0"],
    ]);
  });

  test("skips battery settings on desktop Macs without a battery section", () => {
    expect(plan({ ac: { powermode: "0" } }, desired)).toEqual([]);
  });

  test("supports AC power settings when targeted", () => {
    expect(plan({ ac: { powernap: "1" } }, { ac: { powernap: "0" } })).toEqual([
      ["pmset", "-c", "powernap", "0"],
    ]);
  });
});

describe("apply", () => {
  Testing.effect("reads pmset -g custom and applies differing settings under sudo", () =>
    Effect.gen(function* () {
      const spawner = yield* Testing.fakeSpawner(({ argv }) =>
        argv[0] === "pmset" ? { stdout: sample } : {},
      );

      yield* apply().pipe(Effect.provide(spawner.layer));

      expect((yield* spawner.calls).map((call) => call.argv)).toEqual([
        ["pmset", "-g", "custom"],
        ["sudo", "pmset", "-b", "powermode", "1", "powernap", "0"],
      ]);
    }),
  );

  Testing.effect("skips sudo when all desired settings already match", () =>
    Effect.gen(function* () {
      const spawner = yield* Testing.fakeSpawner(() => ({
        stdout: "Battery Power:\n powermode 1\n powernap 0\n",
      }));

      yield* apply().pipe(Effect.provide(spawner.layer));

      expect((yield* spawner.calls).map((call) => call.argv)).toEqual([["pmset", "-g", "custom"]]);
    }),
  );
});
