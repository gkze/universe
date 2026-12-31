/**
 * Translate a host-supplied intent into a proposal with Goals and Declaration.
 * The bootstrap bundles this program for the QuickJS host. Blood validates
 * the reply and owns all file and database access.
 */
import type { Declared, Intent } from "#Schema";
import { Files, action, materialize } from "#Goals";
import { Declaration } from "#Declaration";
import { Effect } from "effect";
import { plan } from "#Requests";

const mac = { execution: "MacOSARM64", target: "MacOSARM64" } as const;
const computation = (input: typeof Intent.Type) => {
  if ("Text" in input) {
    return Files.text(input.Text.content);
  }
  const { tool, source, destination } = input.Transform;
  const inputs = Files.tree({ input: Files.source(source) });
  const output = action({
    executable: Files.wasm(tool),
    inputs,
    arguments: ["input"],
    output: "output",
  });
  return materialize(output, destination);
};

// oxlint-disable-next-line typescript/promise-function-async -- QuickJS drives the promise returned by Effect directly.
const declare = (input: typeof Intent.Type, limit: number) =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* Effect.yieldNow;
      const goal = computation(input);
      const proposal = Declaration.request(plan(goal, mac), limit);
      const reply: typeof Declared.Type =
        proposal === undefined ? "Limit" : { GoalV1: { proposal } };
      return JSON.stringify(reply);
    }),
  );

Object.defineProperty(globalThis, "declare", { value: declare });
