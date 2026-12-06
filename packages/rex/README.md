# rex

The Rex terminal (macOS): the app, its CLI, its Lua config and its [Catppuccin](https://catppuccin.com)
themes.

## What it provides

- **Rex.app**, hash-pinned from its [Sparkle](https://sparkle-project.org) appcast as a `macos-app:` entry,
  in `~/Applications`.
- **`~/.config/rex/init.lua`** ([`files/rex/init.lua`](files/rex/init.lua)),
  reloaded in a running Rex after dotfiles apply.
- **`~/.local/bin/rex`**, a link to the CLI inside the app, so it works
  outside Rex terminals and always matches the installed app.
- **Themes:** Catppuccin's [Ghostty](https://github.com/catppuccin/ghostty) palettes, pinned to a commit, as
  "Catppuccin Latte" (light) and "Catppuccin Frappé" (dark).
  [`scripts/rex-themes.ts`](scripts/rex-themes.ts) imports and selects them
  through [rex-sdk](https://github.com/gkze/rex-sdk) (a fork, pinned in
  [`package.json`](package.json)), which needs Rex's Remote Control setting,
  turned on here.

The terminal font is a user app's choice. Moving Rex onto
[mise-sparkle](../mise-sparkle) is on the [roadmap](../../docs/roadmap.md#in-progress).
