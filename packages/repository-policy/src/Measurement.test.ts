import { expect, test } from "bun:test";
import { lineRecord } from "#LuaCoverage";
import { probeHit } from "#Probes";
import { regressions } from "#Measurement";

test("Lua lines use a union across runs and count uncalled prototypes once", () => {
  expect(
    lineRecord("demo.lua", [
      ["demo.lua", 5, "0"],
      ["demo.lua", 2, "1"],
      ["demo.lua", 5, "1"],
      ["demo.lua", 2, "1"],
      ["demo.lua", 6, "0"],
    ]),
  ).toBe("SF:demo.lua\nDA:2,1\nDA:5,1\nDA:6,0\nLF:3\nLH:2\nend_of_record");
});

test("a Blood probe needs exactly one execution and the injected trap location", () => {
  const pass = "picked=1 executed=1 passed=1 failed=0 skipped=0 refused=0";
  const fail = "picked=1 executed=1 passed=0 failed=1 skipped=0 refused=0";
  const location = "a.blood:15";
  const hit = `blood trap: assertion_failed in example at ${location}\n${fail}`;
  expect(probeHit(pass, 0, location)).toBe(false);
  expect(probeHit(hit, 1, location)).toBe(true);
  expect(probeHit(hit, 1, "a.blood:1")).toBeUndefined();
  expect(probeHit(fail, 1, location)).toBeUndefined();
  expect(probeHit(pass.replace("executed=1", "executed=0"), 0, location)).toBeUndefined();
});

test("missing evidence, fewer sites and falling coverage all fail the gate", () => {
  const file = "packages/autobrain/src/redact.blood";
  const misses = (hit: number, found: number, suite = "decisions") =>
    regressions([
      {
        file,
        suite,
        metrics: { branches: { hit, found }, lines: "unavailable", functions: "unavailable" },
      },
    ]).filter((failure) => failure.includes(file));
  expect(misses(4, 4)).toEqual([]);
  expect(misses(4, 4, "unrelated")).toHaveLength(1);
  expect(misses(3, 3)).toHaveLength(1);
  expect(misses(4, 5)).toHaveLength(1);
  expect(misses(5, 5)).toEqual([]);
});

test("the native gate requires watchdog and filter evidence only when selected", () => {
  expect(regressions([]).some((file) => file.includes("watchdog"))).toBe(false);
  expect(regressions([], true).some((file) => file.includes("watchdog"))).toBe(true);
});
