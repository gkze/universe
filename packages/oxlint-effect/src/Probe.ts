/**
 * Executed from the staged and installed package, never in the build process.
 */
import { Console, Effect } from "effect";
import { Oxlint, lintText } from "#index";

const report = Effect.all([
  lintText("example.ts", "debugger;\n"),
  lintText("example.ts", "debugger;\n", { rules: { "no-debugger": "off" } }),
  lintText("example.ts", "export var x = 1;\n", { rules: { "no-var": "error" } }),
]).pipe(
  Effect.provide(Oxlint.layer),
  Effect.flatMap((observations) => Console.log(JSON.stringify(observations))),
);

void Effect.runPromise(report);
