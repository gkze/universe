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
  unset (see [gotchas.md](../../docs/gotchas.md#macos)).
- **The `capslock-escape` LaunchAgent:** Caps Lock as Escape on every
  keyboard, applied at each login with `hidutil`.
- **Touch ID for `sudo`:** declares `/etc/pam.d/sudo_local` via
  `[bootstrap.files]` with `pam_tid.so` (included by `/etc/pam.d/sudo` and
  preserved across macOS updates).
- **The `flashspace-power` Meerkat rule**
  ([`files/meerkat/rules/flashspace-power.ts`](files/meerkat/rules/flashspace-power.ts)):
  subscribes to `power.source` via [`packages/meerkat`](../meerkat) so
  FlashSpace runs only on battery power and quits (unhiding all apps) when
  plugged into AC power.
- **The `betterdisplay-external` Meerkat rule**
  ([`files/meerkat/rules/betterdisplay-external.ts`](files/meerkat/rules/betterdisplay-external.ts)):
  subscribes to `display.topology` via [`packages/meerkat`](../meerkat) so
  BetterDisplay launches at login or on plug whenever an external display is
  attached and quits when only the built-in display remains.
- **[`src/Hostname.ts`](src/Hostname.ts)** (`universe macos-desktop
  hostname`): names the Mac in every place macOS keeps a name, asking for
  sudo only when one differs. The package's `pre-packages` hook runs it with
  the name the device sets as `vars.hostname`.
- **[`src/Power.ts`](src/Power.ts)** (`universe macos-desktop power`):
  applies macOS battery power settings via `pmset` (Low Power Mode and Power
  Nap off on battery), asking for sudo only when a setting differs and
  skipping battery keys on desktop Macs. Run by the package's `post-tools`
  hook.
- **Apps:** everyday desktop apps in `~/Applications` via `brew-cask:`,
  hash-pinned `macos-app:` (Muse for Mac and [Raycast Agents](https://www.raycast.com/agents)),
  `zoom:` ([mise-zoom](../mise-zoom)),
  and `sparkle:` ([mise-sparkle](../mise-sparkle): [Clearly](https://clearly.md), and
  [Nimbus](https://github.com/Dearonski/Nimbus) pinned
  by signing certificate because it is not notarized), plus Amphetamine (App
  Store) and [Tailscale](https://tailscale.com) (`/Applications`, required by its network extension).
  See [`mise.toml`](mise.toml) for the full list and Team IDs. [mas](https://github.com/mas-cli/mas) comes
  first so App Store entries can apply; a `final` hook installs the [Catppuccin](https://catppuccin.com)
  plugin in DataGrip.
- **Environment** ([`files/environment.d/50-macos-desktop.conf`](files/environment.d/50-macos-desktop.conf)):
  `XDG_RUNTIME_DIR`, and `~/Applications` as the default cask directory.
- **`home_allow_macos_desktop`:** what macOS itself keeps in `$HOME`.
- **Zsh completions** for mas and [`security`](files/security.zsh), declared
  in [`completions.toml`](completions.toml).

The Dock's pinned apps and tile size are a user app's choice. A GUI app that
serves a feature goes in that feature's package instead.
