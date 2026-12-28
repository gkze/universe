// Run FlashSpace only on battery power: open it when unplugged, and quit it
// while unhiding all visible apps when plugged into AC power.
import { Effect, Option, Schema } from "effect";
import { AppsControl, AppsOpen, Exec, rule, State } from "meerkat";

const FLASHSPACE_BUNDLE_ID = "pl.wojciechkulik.FlashSpace";
const UNHIDE_APPS_SCRIPT =
  'tell application "System Events" to set visible of every process whose background only is false to true';
const Providing = Schema.Literals(["ac", "battery"]);

const applyPowerMode = (
  providing: "ac" | "battery",
): Effect.Effect<void, unknown, AppsOpen | AppsControl | Exec> =>
  Effect.gen(function* applyPowerModeEffect() {
    if (providing === "battery") {
      const appsOpen = yield* AppsOpen;
      yield* appsOpen.open({ bundleId: FLASHSPACE_BUNDLE_ID, activate: false });
      return;
    }
    const appsControl = yield* AppsControl;
    const exec = yield* Exec;
    yield* appsControl.quit(FLASHSPACE_BUNDLE_ID).pipe(Effect.ignore);
    yield* exec.run({
      path: "/usr/bin/osascript",
      args: ["-e", UNHIDE_APPS_SCRIPT],
    });
  });

export const flashSpacePower = rule({
  name: "flashspace-power",
  on: "power.source",
  capabilities: {
    apps: { open: true, control: true },
    exec: { allow: ["/usr/bin/osascript"] },
  },
  handle: (event) =>
    Effect.gen(function* handlePowerSource() {
      if (event.providing !== "ac" && event.providing !== "battery") return;
      const state = yield* State;
      const prev = yield* state.get("providing", Providing);
      if (Option.isSome(prev) && prev.value === event.providing) return;
      yield* state.set("providing", event.providing, Providing);
      yield* applyPowerMode(event.providing);
    }),
});
