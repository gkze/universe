// Keeps a log of when any input device starts or stops being used, which is
// what the microphone indicator in the menu bar reflects. Which apps use the
// microphone is what you are doing, so the rule names the kind it observes.
import { Effect, Option, Schema } from "effect";
import { State, rule } from "meerkat";

const Inputs = Schema.Array(Schema.String);

export const log = rule({
  name: "log",
  on: "audio.inUse",
  capabilities: { observe: { allow: ["audio.inUse"] } },
  handle: (event, meta) =>
    Effect.gen(function* () {
      const inputs = event.running
        .filter((entry) => entry.direction === "input")
        .map((entry) => entry.device.name ?? entry.device.uid ?? "unknown");
      const state = yield* State;
      const previous = Option.getOrElse(yield* state.get("inputs", Inputs), () => []);
      yield* state.set("inputs", inputs, Inputs);
      if (meta.replayed) return;
      if (inputs.length > previous.length)
        yield* Effect.log("microphone in use:", inputs.join(", "));
      if (inputs.length === 0 && previous.length > 0) yield* Effect.log("microphone released");
    }),
});
