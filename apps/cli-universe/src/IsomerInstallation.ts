/**
 * Request the same private macOS installation in the package, generator,
 * and SDK integration tests. Each test supplies its own tree and checks
 * both the first delivery and the replay of this immutable request.
 */
import { plan, realize } from "@universe/isomer/Requests";
import type { Declaration } from "@universe/isomer";
import { Effect } from "effect";
import { evaluate } from "@universe/isomer/Client";
import { materialize } from "@universe/isomer";

const mac = { execution: "MacOSARM64", target: "MacOSARM64" } as const;

export const installation = Effect.fn("Isomer.installation")(function* (
  tree: Declaration<"Directory">,
  state: string,
  sources: string,
) {
  const goal = plan(materialize(tree, "package"), mac);
  return yield* evaluate(realize(goal, { state, sources }));
});
