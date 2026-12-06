// Run FlashSpace only on battery power: open it when unplugged, and quit it
// while unhiding all visible apps when plugged into AC power.
import { rule } from "meerkat";

const FLASHSPACE_BUNDLE_ID = "pl.wojciechkulik.FlashSpace";
const UNHIDE_APPS_SCRIPT =
  'tell application "System Events" to set visible of every process whose background only is false to true';

export const flashSpacePower = rule({
  name: "flashspace-power",
  on: "power.source",
  capabilities: {
    apps: { open: true, control: true },
    exec: { allow: ["/usr/bin/osascript"] },
  },
  async handle(event, ctx) {
    if (event.providing !== "ac" && event.providing !== "battery") return;
    const prev = await ctx.state.get<string>("providing");
    if (prev === event.providing) return;
    await ctx.state.set("providing", event.providing);

    if (event.providing === "battery")
      await ctx.apps.open({ bundleId: FLASHSPACE_BUNDLE_ID, activate: false });
    else {
      try {
        await ctx.apps.quit(FLASHSPACE_BUNDLE_ID);
      } catch {
        // FlashSpace is already not running.
      }
      await ctx.exec({
        path: "/usr/bin/osascript",
        args: ["-e", UNHIDE_APPS_SCRIPT],
      });
    }
  },
});
