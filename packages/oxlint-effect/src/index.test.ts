import { Effect, Layer, Option, Result } from "effect";
import { Oxlint, lintText } from "#index";
import { describe, expect, test } from "bun:test";
import type { Diagnostic } from "#index";

const runWith = <Value, Failure>(
  effect: Effect.Effect<Value, Failure, Oxlint>,
  layer: Layer.Layer<Oxlint> = Oxlint.layer,
) => {
  const provided = effect.pipe(Effect.provide(layer));
  return Effect.runSync(Effect.result(provided));
};

describe("lintText", () => {
  test("reports a default (correctness) rule, as a warning, with its code, span and docs", () => {
    const result = runWith(lintText("example.ts", "debugger;\n"));
    expect(
      Result.map(result, (diagnostics) =>
        diagnostics.map(({ code, severity, message, labels, url }) => ({
          code,
          severity,
          message,
          labels,
          hasDocUrl: Option.exists(url, (href) => href.includes("no-debugger")),
        })),
      ),
    ).toEqual(
      Result.succeed([
        {
          code: Option.some("eslint(no-debugger)"),
          severity: "Warning",
          message: "`debugger` statement is not allowed",
          labels: [{ start: 0, end: 9, message: Option.none() }],
          hasDocUrl: true,
        },
      ]),
    );
  });

  test("follows the config: an allowed rule reports nothing", () => {
    const result = runWith(
      lintText("example.ts", "debugger;\n", { rules: { "no-debugger": "off" } }),
    );
    expect(result).toEqual(Result.succeed([]));
  });

  test("enables rules outside the defaults, at the configured severity", () => {
    const result = runWith(
      lintText("example.ts", "export var x = 1;\n", { rules: { "no-var": "error" } }),
    );
    expect(
      Result.map(result, (diagnostics) =>
        diagnostics.map(({ code, severity }) => ({ code, severity })),
      ),
    ).toEqual(Result.succeed([{ code: Option.some("eslint(no-var)"), severity: "Error" }]));
  });

  test("fails with OxlintError on an invalid config", () => {
    const result = runWith(lintText("example.ts", "", { rules: { "no-such-rule": "error" } }));
    expect(Result.isFailure(result) && result.failure._tag).toBe("OxlintError");
  });

  test("delegates to an injected Oxlint layer without loading native rules", () => {
    const canned: readonly Diagnostic[] = [
      {
        code: Option.some("fake(rule)"),
        severity: "Error",
        message: "synthetic",
        labels: [],
        helpMessage: Option.none(),
        url: Option.none(),
      },
    ];
    const fakeLayer = Layer.succeed(Oxlint, {
      lintText: () => Effect.succeed(canned),
    });
    const result = runWith(lintText("virtual.ts", "const x = 1;"), fakeLayer);
    expect(result).toEqual(Result.succeed(canned));
  });
});
