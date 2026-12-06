import { Name, plan } from "#hostname";
import { Option, Schema } from "effect";
import { describe, expect, test } from "bun:test";
import type { Names } from "#hostname";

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
