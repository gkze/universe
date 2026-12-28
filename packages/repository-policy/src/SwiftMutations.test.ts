import { expect, test } from "bun:test";
import { swiftVerdict } from "#SwiftMutations";

const check = (exit: number, log: string) =>
  swiftVerdict("decision", "GuardTests.swift", { exit, log });
test("a Swift control requires the named test, its source and a single execution", () => {
  const prefix = "◇ Test decision() started.\n";
  const summary = "Test run with 1 test in 1 suite";
  const failed = `${prefix}✘ Test decision() recorded an issue at GuardTests.swift:5:8: Expectation failed: value
✘ Test decision() failed after 0.01 seconds.
✘ ${summary} failed`;
  expect(check(1, failed)).toBe("killed");
  expect(check(1, failed.replace("GuardTests", "Other"))).toBe("invalid");
  expect(check(1, failed.replace("Expectation failed:", "Error:"))).toBe("invalid");
  expect(check(1, failed.replace("1 test", "2 tests"))).toBe("invalid");
  expect(check(0, "No matching test cases were run")).toBe("invalid");
  expect(check(0, `${prefix}✔ Test decision() passed\n✔ ${summary} passed`)).toBe("survived");
});
