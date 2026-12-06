import { Effect, Result } from "effect";
import { describe, expect, test } from "bun:test";
import { lintText } from "#index";

const run = <Value, Failure>(effect: Effect.Effect<Value, Failure>) =>
  Effect.runSync(Effect.result(effect));

describe("lintText", () => {
  test("reports a default (correctness) rule, as a warning, with its code, span and docs", () => {
    const result = run(lintText("example.ts", "debugger;\n"));
    expect(Result.isSuccess(result)).toBe(true);
    if (!Result.isSuccess(result)) {
      return;
    }
    const [diagnostic, ...rest] = result.success;
    expect(rest).toEqual([]);
    expect(diagnostic).toMatchObject({
      code: "eslint(no-debugger)",
      severity: "Warning",
      message: "`debugger` statement is not allowed",
      labels: [{ start: 0, end: 9 }],
    });
    expect(diagnostic?.labels[0]?.message).toBeNull();
    expect(diagnostic?.url).toContain("no-debugger");
  });

  test("follows the config: an allowed rule reports nothing", () => {
    const result = run(lintText("example.ts", "debugger;\n", { rules: { "no-debugger": "off" } }));
    expect(result).toEqual(Result.succeed([]));
  });

  test("enables rules outside the defaults, at the configured severity", () => {
    const result = run(
      lintText("example.ts", "export var x = 1;\n", { rules: { "no-var": "error" } }),
    );
    expect(
      Result.isSuccess(result) && result.success.map(({ code, severity }) => ({ code, severity })),
    ).toEqual([{ code: "eslint(no-var)", severity: "Error" }]);
  });

  test("fails with OxlintError on an invalid config", () => {
    const result = run(lintText("example.ts", "", { rules: { "no-such-rule": "error" } }));
    expect(Result.isFailure(result) && result.failure._tag).toBe("OxlintError");
  });
});
