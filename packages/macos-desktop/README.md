# macos-desktop

The macOS desktop itself: system preferences, the keyboard, the hostname,
and the everyday GUI apps that serve no other package's feature. macOS only.

## What it provides

- **Settings:** Finder's path bar; an auto-hiding Dock with no delay or
  animation and `minimize-to-application`; native edge-drag tiling off
  (Rectangle owns snapping); key repeat instead of press-and-hold; Tab moving
  focus between every control (keyboard navigation); tap to click. A
  `post-defaults` hook makes running processes pick them up.
- **Screen zoom:** scrolling with Control held zooms the screen. The package
  sets the four preferences System Settings writes for it, and the hook posts
  the notification that makes the accessibility daemon act on them. Two of the
  preferences are in a domain macOS lets only an app with Full Disk Access
  write, so the terminal that runs bootstrap needs that access while they are
  unset (see [gotchas.md](../../docs/gotchas.md)).
- **The `capslock-escape` LaunchAgent:** Caps Lock as Escape on every
  keyboard, applied at each login with `hidutil`.
- **The `flashspace-power` LaunchAgent** ([`scripts/flashspace-power.ts`](scripts/flashspace-power.ts)):
  listens to `pmset -g pslog` (event-driven, no polling) so FlashSpace runs only
  on battery power and quits (unhiding all apps) when plugged into AC power.
- **The `betterdisplay-external` LaunchAgent** ([`scripts/betterdisplay-external.ts`](scripts/betterdisplay-external.ts)):
  runs `display-notify` ([`packages/display-notify`](../display-notify))
  so BetterDisplay launches only when an external display is attached and quits
  on the built-in display alone.
- **[`scripts/hostname.ts`](scripts/hostname.ts):** names the Mac in every
  place macOS keeps a name, asking for sudo only when one differs. The
  package's `pre-packages` hook runs it with the name the device sets as
  `vars.hostname`.
- **[`scripts/power.ts`](scripts/power.ts):** applies macOS battery power
  settings via `pmset` (Low Power Mode on battery, Power Nap off on battery),
  asking for sudo only when a setting differs and skipping battery keys on
  desktop Macs. Run by the package's `post-tools` hook.
- **Apps:** everyday desktop apps in `~/Applications` via `brew-cask:`,
  hash-pinned `macos-app:` (Muse for Mac), `zoom:` ([mise-zoom](../mise-zoom)),
  and `sparkle:` ([mise-sparkle](../mise-sparkle): Clearly, and Nimbus pinned
  by signing certificate because it is not notarized), plus Amphetamine (App
  Store) and Tailscale (`/Applications`, required by its network extension).
  See [`mise.toml`](mise.toml) for the full list and Team IDs. `mas` comes
  first so App Store entries can apply; a `final` hook installs the Catppuccin
  plugin in DataGrip.
- **Environment** ([`files/environment.d/50-macos-desktop.conf`](files/environment.d/50-macos-desktop.conf)):
  `XDG_RUNTIME_DIR`, and `~/Applications` as the default cask directory.
- **`home_allow_macos_desktop`:** what macOS itself keeps in `$HOME`.
- **Zsh completions** for mas, in [`completions.toml`](completions.toml).

The Dock's pinned apps and tile size are a user app's choice. A GUI app that
serves a feature goes in that feature's package instead.
