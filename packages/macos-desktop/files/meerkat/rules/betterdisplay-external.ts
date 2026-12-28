// Run BetterDisplay only while an external display is attached: open it at
// login or on plug when any external display is online, and quit it when
// only the built-in display remains.
import { Effect } from "effect";
import { AppsControl, AppsOpen, rule } from "meerkat";

const BETTERDISPLAY_BUNDLE_ID = "pro.betterdisplay.BetterDisplay";

export const betterDisplayExternal = rule({
  name: "betterdisplay-external",
  on: "display.topology",
  capabilities: { apps: { open: true, control: true } },
  handle: (event) =>
    Effect.gen(function* handleDisplayTopology() {
      if (event.hasExternal) {
        const appsOpen = yield* AppsOpen;
        yield* appsOpen.open({ bundleId: BETTERDISPLAY_BUNDLE_ID, activate: false });
      } else {
        const appsControl = yield* AppsControl;
        yield* appsControl.quit(BETTERDISPLAY_BUNDLE_ID).pipe(Effect.ignore);
      }
    }),
});
