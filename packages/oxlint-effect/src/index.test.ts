import { Effect, Layer, Option, Result } from "effect";
import { Oxlint, lintText } from "#index";
import { describe, expect, test } from "bun:test";
import type { Diagnostic } from "#index";

/* oxlint-disable typescript/promise-function-async -- Bun test runners accept the Promise returned by Effect.runPromise directly. */
const check = <Value, Failure>(
  effect: Effect.Effect<Value, Failure, Oxlint>,
  assert: (result: Result.Result<Value, Failure>) => void,
  layer: Layer.Layer<Oxlint> = Oxlint.layer,
): Promise<void> => {
  const provided = Effect.provide(effect, layer);
  const inspected = Effect.map(Effect.result(provided), (result) => {
    assert(result);
  });
  return Effect.runPromise(inspected);
};

describe("lintText", () => {
  test("reports a default (correctness) rule, as a warning, with its code, span and docs", () =>
    check(lintText("example.ts", "debugger;\n"), (result) => {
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
    }));

  test("follows the config: an allowed rule reports nothing", () =>
    check(lintText("example.ts", "debugger;\n", { rules: { "no-debugger": "off" } }), (result) => {
      expect(result).toEqual(Result.succeed([]));
    }));

  test("enables rules outside the defaults, at the configured severity", () =>
    check(
      lintText("example.ts", "export var x = 1;\n", { rules: { "no-var": "error" } }),
      (result) => {
        expect(
          Result.map(result, (diagnostics) =>
            diagnostics.map(({ code, severity }) => ({ code, severity })),
          ),
        ).toEqual(Result.succeed([{ code: Option.some("eslint(no-var)"), severity: "Error" }]));
      },
    ));

  test("fails with OxlintError on an invalid config", () =>
    check(lintText("example.ts", "", { rules: { "no-such-rule": "error" } }), (result) => {
      expect(Result.isFailure(result) && result.failure._tag).toBe("OxlintError");
    }));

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
    return check(
      lintText("virtual.ts", "const x = 1;"),
      (result) => {
        expect(result).toEqual(Result.succeed(canned));
      },
      fakeLayer,
    );
  });
});
/* oxlint-enable typescript/promise-function-async */
