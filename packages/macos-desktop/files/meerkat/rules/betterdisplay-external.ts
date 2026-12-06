// Run BetterDisplay only while an external display is attached: open it at
// login or on plug when any non-builtin display is online, and quit it when
// only the built-in display remains.
import { rule } from "meerkat";

const BETTERDISPLAY_BUNDLE_ID = "pro.betterdisplay.BetterDisplay";

export const betterDisplayExternal = rule({
  name: "betterdisplay-external",
  on: "display.topology",
  capabilities: { apps: { open: true, control: true } },
  async handle(event, ctx) {
    if (event.hasExternal)
      await ctx.apps.open({ bundleId: BETTERDISPLAY_BUNDLE_ID, activate: false });
    else
      try {
        await ctx.apps.quit(BETTERDISPLAY_BUNDLE_ID);
      } catch {
        // BetterDisplay is already not running.
      }
  },
});
