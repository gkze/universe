import { describe, expect, test } from "bun:test";
import { plan } from "#betterdisplay-external";

describe("plan", () => {
  test("opens BetterDisplay when an external display is attached", () => {
    expect(plan("external")).toEqual([["open", "-b", "pro.betterdisplay.BetterDisplay"]]);
  });

  test("quits BetterDisplay if running on built-in display only", () => {
    expect(plan("builtin")).toEqual([
      [
        "osascript",
        "-e",
        'if application id "pro.betterdisplay.BetterDisplay" is running then tell application id "pro.betterdisplay.BetterDisplay" to quit',
      ],
    ]);
  });
});
