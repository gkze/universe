// Notifies once per discharge when the battery falls below 15 %, and takes
// the notification back once the battery recovers.
import { Effect, Option, Schema } from "effect";
import { Notify, State, rule } from "meerkat";

/** Warn below this charge; re-arm once it recovers to `REARM_PERCENT`. */
const WARN_PERCENT = 15;
const REARM_PERCENT = 20;

const notifyLow = (percent: number) =>
  Effect.gen(function* () {
    const notify = yield* Notify;
    const state = yield* State;
    yield* notify.send({
      id: "low-battery",
      title: "Battery low",
      body: `${percent.toFixed(0)} % remaining`,
    });
    yield* state.set("warned", true, Schema.Boolean);
  });

const clearWarning = Effect.gen(function* () {
  const notify = yield* Notify;
  const state = yield* State;
  yield* notify.withdraw("low-battery");
  yield* state.set("warned", false, Schema.Boolean);
});

export const warn = rule({
  name: "warn",
  on: "power.source",
  match: { providing: "battery" },
  capabilities: { notify: true },
  handle: (event) =>
    Effect.gen(function* () {
      const [battery] = event.batteries;
      const percent = battery?.currentCapacityPercent;
      if (percent === undefined) return;
      const state = yield* State;
      const warned = Option.getOrElse(yield* state.get("warned", Schema.Boolean), () => false);
      if (percent < WARN_PERCENT && !warned) yield* notifyLow(percent);
      else if (percent >= REARM_PERCENT && warned) yield* clearWarning;
    }),
});
