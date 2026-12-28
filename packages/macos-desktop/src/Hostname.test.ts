import * as Testing from "effected/bun/testing";
import { Effect, Option, Result, Schema } from "effect";
import { Name, plan, readNames } from "#Hostname";
import { describe, expect, test } from "bun:test";
import type { Names } from "#Hostname";
import { ScriptedSpawner } from "effected/commands/ScriptedSpawner";
import { sudo } from "#Macos";

const smb = "/Library/Preferences/SystemConfiguration/com.apple.smb.server";

const named = (name: string, netBios: string): Names => ({
  ComputerName: Option.some(name),
  LocalHostName: Option.some(name),
  HostName: Option.some(name),
  NetBIOSName: Option.some(netBios),
});

describe("plan", () => {
  test("does nothing when every name already matches", () => {
    expect(plan(named("zeus", "ZEUS"), "zeus")).toEqual([]);
  });

  test("sets every name on a fresh Mac, where HostName is unset, then refreshes lookups", () => {
    expect(
      plan(
        {
          ComputerName: Option.some("MacBook Pro"),
          LocalHostName: Option.some("MacBook-Pro"),
          HostName: Option.none(),
          NetBIOSName: Option.none(),
        },
        "zeus",
      ),
    ).toEqual([
      ["scutil", "--set", "ComputerName", "zeus"],
      ["scutil", "--set", "LocalHostName", "zeus"],
      ["scutil", "--set", "HostName", "zeus"],
      ["defaults", "write", smb, "NetBIOSName", "-string", "ZEUS"],
      ["dscacheutil", "-flushcache"],
      ["killall", "-HUP", "mDNSResponder"],
    ]);
  });

  test("sets only the names that differ", () => {
    expect(plan({ ...named("zeus", "ZEUS"), HostName: Option.some("old") }, "zeus")).toEqual([
      ["scutil", "--set", "HostName", "zeus"],
      ["dscacheutil", "-flushcache"],
      ["killall", "-HUP", "mDNSResponder"],
    ]);
  });

  test("compares NetBIOS names case-insensitively", () => {
    expect(plan(named("zeus", "zeus"), "zeus")).toEqual([]);
  });
});

describe("Name", () => {
  const isName = Schema.is(Name);

  test.each(["zeus", "a", "mac-1", "x".repeat(15)])("accepts %p", (name) => {
    expect(isName(name)).toBe(true);
  });

  test.each(["", "-zeus", "zeus-", "zeus.local", "my mac", "x".repeat(16)])(
    "rejects %p",
    (name) => {
      expect(isName(name)).toBe(false);
    },
  );
});

describe("readNames", () => {
  Testing.effect("trims stdout from set stores and returns none on CommandFailedError", () =>
    Effect.gen(function* () {
      const spawner = ScriptedSpawner.make((command, args) => {
        if (command === "scutil" && args[1] === "ComputerName") {
          return { stdout: "zeus\n" };
        }
        if (command === "scutil" && args[1] === "LocalHostName") {
          return { stdout: "  zeus  \n" };
        }
        if (command === "scutil" && args[1] === "HostName") {
          return { exit: 1, stderr: "HostName: not set" };
        }
        return { stdout: "ZEUS\n" };
      });

      const current = yield* readNames.pipe(Effect.provide(spawner.layer));

      expect(current).toEqual({
        ComputerName: Option.some("zeus"),
        LocalHostName: Option.some("zeus"),
        HostName: Option.none(),
        NetBIOSName: Option.some("ZEUS"),
      });
    }),
  );
});

describe("sudo", () => {
  Testing.effect("prepends sudo to argv and runs the command", () =>
    Effect.gen(function* () {
      const spawner = ScriptedSpawner.make(() => ({}));

      yield* sudo("power", ["pmset", "-b", "powernap", "0"]).pipe(Effect.provide(spawner.layer));

      expect(spawner.spawns.map((call) => call.args.toSpliced(0, 0, call.command))).toEqual([
        ["sudo", "pmset", "-b", "powernap", "0"],
      ]);
    }),
  );

  Testing.effect("propagates CommandFailedError when sudo exits non-zero", () =>
    Effect.gen(function* () {
      const spawner = ScriptedSpawner.make(() => ({ exit: 1 }));

      const outcome = yield* Effect.result(
        sudo("hostname", ["scutil", "--set", "HostName", "zeus"]).pipe(
          Effect.provide(spawner.layer),
        ),
      );

      expect(Result.isFailure(outcome)).toBe(true);
      if (Result.isFailure(outcome)) {
        expect(outcome.failure._tag).toBe("CommandFailedError");
      }
    }),
  );
});
