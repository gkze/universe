# xcode

Xcode: Apple's IDE, SDKs and simulators, set up for building macOS and iOS
apps from the command line (`xcodebuild`, a build agent over SSH). macOS only.

## What it provides

- **Xcode**, from the Mac App Store (`mas:497799835`), in `/Applications`,
  where the App Store always installs. It updates through the App Store. [mas](https://github.com/mas-cli/mas)
  comes from [macos-desktop](../macos-desktop), which every Mac links.
- **A [`post-packages` hook](mise.toml)** that runs [`src/Bin.ts`](src/Bin.ts) with
  `setup`. The same [setup routine](src/Xcode.ts) is available through
  [`universe xcode setup`](../../apps/cli-universe). It does nothing until Xcode is installed.
- **[Catppuccin](https://catppuccin.com) themes:** `Catppuccin Latte.xccolortheme` and
  `Catppuccin Frappé.xccolortheme` from [`catppuccin/xcode`](https://github.com/catppuccin/xcode), linked into
  `~/Library/Developer/Xcode/UserData/FontAndColorThemes/` and selected as
  Xcode's light and dark themes via `com.apple.dt.Xcode` defaults.

The script checks each step first and asks for sudo only for one that is
needed:

1. Select Xcode as the active developer directory (`xcode-select
   --switch`), in place of the Command Line Tools.
2. Accept Xcode's license (`xcodebuild -license accept`).
3. Run its first-launch setup (`xcodebuild -runFirstLaunch`).
4. Download the iOS platform, the simulator runtime that building for iOS
   needs (`xcodebuild -downloadPlatform iOS`, several gigabytes, no sudo).

Linking this package counts as accepting Xcode's license, as declaring a
`zed:` package accepts Zed's terms.

[mise](https://mise.jdx.dev) can't install Xcode the first time: it runs `mas install` without root,
and mas 7 needs root. Get it once by hand, then bootstrap
(see [gotchas.md](../../docs/gotchas.md#mise)):

```bash
sudo "$(mise which mas)" get 497799835 && mise bootstrap
```
