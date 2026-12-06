import { describe, expect, test } from "bun:test";
import { parsePowerSource, plan } from "#flashspace-power";
import { Option } from "effect";

describe("parsePowerSource", () => {
  test("parses AC power header", () => {
    expect(parsePowerSource("Now drawing from 'AC Power'")).toEqual(Option.some("ac"));
  });

  test("parses battery power header", () => {
    expect(parsePowerSource("Now drawing from 'Battery Power'")).toEqual(Option.some("battery"));
  });

  test.each([
    "",
    "Logging IORegisterForSystemPower sleep/wake messages",
    "2026-12-01 14:06:17 -0800 IOPSNotificationCreateRunLoopSource",
    " -InternalBattery-0 (id=24313955)\t13%; charging; 2:25 remaining present: true",
  ])("ignores non-header line %p", (line) => {
    expect(parsePowerSource(line)).toEqual(Option.none());
  });
});

describe("plan", () => {
  test("opens FlashSpace on battery power", () => {
    expect(plan("battery")).toEqual([["open", "-b", "pl.wojciechkulik.FlashSpace"]]);
  });

  test("quits FlashSpace if running and unhides apps on AC power", () => {
    expect(plan("ac")).toEqual([
      [
        "osascript",
        "-e",
        'if application id "pl.wojciechkulik.FlashSpace" is running then tell application id "pl.wojciechkulik.FlashSpace" to quit',
      ],
      [
        "osascript",
        "-e",
        'tell application "System Events" to set visible of every process whose background only is false to true',
      ],
    ]);
  });
});
