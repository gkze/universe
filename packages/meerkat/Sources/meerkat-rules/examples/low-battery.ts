// Notifies once per discharge when the battery falls below 15 %, and takes
// the notification back once the battery recovers.
import { Effect, Option, Schema } from "effect";
import { Notify, rule, State } from "meerkat";

/** Warn below this charge; re-arm once it recovers to `REARM_PERCENT`. */
const WARN_PERCENT = 15;
const REARM_PERCENT = 20;

export const warn = rule({
  name: "warn",
  on: "power.source",
  match: { providing: "battery" },
  capabilities: { notify: true },
  handle: (event) =>
    Effect.gen(function* () {
      const battery = event.batteries[0];
      const percent = battery?.currentCapacityPercent;
      if (percent === undefined) return;
      const state = yield* State;
      const notify = yield* Notify;
      const warned = Option.getOrElse(yield* state.get("warned", Schema.Boolean), () => false);
      if (percent < WARN_PERCENT && !warned) {
        yield* notify.send({
          id: "low-battery",
          title: "Battery low",
          body: `${percent.toFixed(0)} % remaining`,
        });
        yield* state.set("warned", true, Schema.Boolean);
      } else if (percent >= REARM_PERCENT && warned) {
        yield* notify.withdraw("low-battery");
        yield* state.set("warned", false, Schema.Boolean);
      }
    }),
});
