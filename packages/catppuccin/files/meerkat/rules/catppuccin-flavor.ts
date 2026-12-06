// Sync Catppuccin flavor (Latte in light mode, Frappe in dark mode) whenever
// macOS appearance changes, including Auto sunrise/sunset transitions.
import { rule } from "meerkat";

export const catppuccinFlavor = rule({
  name: "catppuccin-flavor",
  on: "appearance.theme",
  capabilities: { exec: { allow: ["/bin/zsh"] } },
  async handle(event, ctx) {
    const mode = event.dark ? "dark" : "light";
    await ctx.exec({
      path: "/bin/zsh",
      args: [
        "-lc",
        'bun "$XDG_CONFIG_HOME/mise/conf.d/catppuccin/scripts/catppuccin-flavor.ts" "$XDG_CONFIG_HOME/catppuccin" "$1"',
        "_",
        mode,
      ],
    });
  },
});
