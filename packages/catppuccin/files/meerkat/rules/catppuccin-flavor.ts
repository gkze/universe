// Sync Catppuccin flavor (Latte in light mode, Frappe in dark mode) whenever
// macOS appearance changes, including Auto sunrise/sunset transitions.
import { Effect } from "effect";
import { Exec, rule } from "meerkat";

export const catppuccinFlavor = rule({
  name: "catppuccin-flavor",
  on: "appearance.theme",
  capabilities: { exec: { allow: ["/bin/zsh"] } },
  handle: (event) =>
    Effect.gen(function* handleAppearanceTheme() {
      const mode = event.dark ? "dark" : "light";
      const exec = yield* Exec;
      yield* exec.run({
        path: "/bin/zsh",
        args: [
          "-lc",
          'bun "$XDG_CONFIG_HOME/mise/conf.d/catppuccin/src/Bin.ts" flavor "$XDG_CONFIG_HOME/catppuccin" "$1"',
          "_",
          mode,
        ],
      });
    }),
});
