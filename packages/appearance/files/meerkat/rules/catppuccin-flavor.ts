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
          'bun "$XDG_CONFIG_HOME/mise/conf.d/appearance/src/Bin.ts" flavor "${XDG_STATE_HOME:-$HOME/.local/state}/appearance" "$1"',
          "_",
          mode,
        ],
      });
    }),
});
