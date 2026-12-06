# Gotchas

Non-obvious behavior found while building universe, so nobody rediscovers it
the hard way. Add an entry when something surprising costs time.

- [mise](#mise)
- [macOS](#macos)
- [Coding agents and CLIs](#coding-agents-and-clis)
- [The YubiKey and OpenPGP](#the-yubikey-and-openpgp)
- [Git](#git)
- [Zed](#zed)
- [Zoom](#zoom)
- [Neovim](#neovim)
- [Rex](#rex)
- [TypeScript](#typescript)
- [Effect](#effect)
- [Sequoia and the Secure Enclave](#sequoia-and-the-secure-enclave)
- [Linters and formatters](#linters-and-formatters)
- [Shell](#shell)

## mise

- **The conda backend can't choose a build variant.** Its only option is
  `channel`, and it solves `name==version`, so `conda:luarocks` gets the
  default build (Lua 5.5), never the `lua51` or `luajit` one. [`packages/neovim`](../packages/neovim)
  points [LuaRocks](https://luarocks.org) at a separate `conda:luajit` with `--lua-dir` instead.
- **LuaRocks reports Apple silicon as `macosx-x86_64`.** Its platform
  detection (`luarocks/core/sysdetect.lua`) reads the interpreter's path from
  `arg[-1]`, which a launcher that runs `lua -e …` (conda-forge's does) turns
  into the `-e` code, so it falls back to `/bin/sh`. That's a universal binary,
  and for one it reads the first slice, x86_64. LuaRocks then misses
  `macosx-aarch64` binary rocks and builds from source (Rust, for rocks.nvim's
  `toml-edit`). Set `arch` in the LuaRocks config: rocks.nvim's generated
  config does, and packages/neovim's bootstrap writes one.
- **conda-forge's `xz` installs no commands.** It's a metapackage; the
  `xz` binaries are in `xz-tools`. mise links only a conda package's own
  binaries, so a metapackage gives an empty `.mise-bins`.
- **One tool key installs one release asset.** A repository that publishes
  binaries as separate assets (EmmyLua: `emmylua_check`, `emmylua_ls`) needs a
  second name: `[tool_alias]` gives it its own key and install directory.
  Option brackets (`tool[matching=...]`) don't: mise merges them into the
  same tool.
- **`[bootstrap.plugins]` links only absolute paths.** mise hands the value
  to its plugin installer as written. That installer links a local directory
  only when the path is absolute (mise 2026.11.12, `local_plugin_source_path`);
  `[plugins]` resolves relative paths against its file first, but
  `[bootstrap.plugins]` doesn't, so the Zed plugin's `zed = "."` would be
  cloned as a git URL and fail. A plugin already installed is left alone, so
  the [README](../README.md#first-run)'s first run links it by hand (`mise plugins link`) before
  bootstrap. A git URL with a subdirectory
  (`git::<repository URL>//packages/mise-zed?ref=main`) would work, but it
  installs from the remote rather than the checkout and puts a forge path in a
  package. Moving the plugin's directory breaks the link too: after the Zed
  plugin moved into [`packages/zed`](../packages/zed), and again into [`packages/mise-zed`](../packages/mise-zed), the
  plan reports `zed:nightly` as "package plugin is not installed" until it is
  linked again.
- **Plugin packages install after tools,** whatever they need. Bootstrap runs
  them in a phase of their own after `tools` (plugins may require tools), so
  an app a plugin installs is missing during dotfiles and macOS defaults.
  [`packages/zed`](../packages/zed) installs Zed from a pre-dotfiles hook
  (`mise bootstrap packages apply --manager zed`); `mise` run from a hook joins
  the running bootstrap's operation instead of taking its own lock.
- **A missing dotfile source stops the whole dotfiles phase.** mise checks
  every entry's source first ("sources do not exist") and applies none of them
  when one is missing, for links as well as copies. A link into an app
  bootstrap hasn't installed yet, or a licensed file not fetched yet, fails
  everything else with it.
- **A Dock that names a missing app stops all macOS defaults.** mise checks
  every app in `[bootstrap.settings.macos.dock] apps` before writing any
  preference ("Dock application is unavailable"), so the Dock's apps must be
  installed before the defaults phase, MDM's included.
- **`mise exec` with no tool arguments installs every missing tool,** from
  every config it loads, not just the command's. With `-C` the repository
  that is the whole development toolchain. Name the tool
  (`mise exec github:oven-sh/bun -- bun …`) to install only it; the auto
  `[deps]` providers still run. `mise deps install` has no such scope: it
  installs every tool first.
- **Templates aren't expanded in `[bootstrap.plugins]`:** `{{ config_root }}`
  stays literal.
- **Hooks for one phase concatenate across packages in `conf.d` name order**
  (`mise bootstrap plan` lists them as `hook:post-tools:1`, `:2`, …). An
  ordering dependency between packages would therefore be a naming
  dependency, so hooks avoid one: `shell`'s completions hook runs through
  `mise -C <repository>`, which installs the Bun workspace itself when it is
  stale, and doesn't rely on `runtimes`' hook having run first.
- **mise's templates reject Tera's `is starting_with(...)` test** ("Found
  string but expected identifier"). When iterating vars in Tera, compare a
  truncated prefix instead (`name | truncate(length=11, end="")`);
  [`packages/xdg`](../packages/xdg)'s guard has since moved to [`packages/xdg/scripts/guard.ts`](../packages/xdg/scripts/guard.ts).
- **Identical `[dotfiles]` keys collide across packages.** mise merges every
  fragment into one table keyed by target path, so two packages can't both
  declare `"~"`.
- **`mise bootstrap macos defaults apply` skips bootstrap hooks.** Use
  `mise bootstrap` or `mise bootstrap --only macos-defaults` to also get the live
  settings reload.
- **Hooks run under `sh -o errexit`.** Put the line that must succeed first and
  tolerate failure on the rest (`killall Dock || true`). mise's log echoes only
  the first line of a multi-line hook.
- **mise doesn't read gh's Keychain-stored login.** Without the
  `github.credential_command` setting, GitHub's anonymous rate limit breaks
  installs and attestation checks. mise has no way to resolve a tool in the
  command: it adds no tools to its `PATH` and strips its own shims, and a shim
  or `mise exec` there can loop back into the token lookup. So the command
  names gh's install path through the `latest` link, with a glob for the
  versioned folder aqua unpacks, rather than the one-version path `mise which`
  prints (which mise's docs suggest).
- **Template `read_file()` paths resolve from the config file's directory**,
  not the template's (mise's function table says otherwise; its `exec()`
  section is right). `files/starship/*.tera` therefore reads
  `files/starship/settings.toml`, relative to `packages/starship`.
- **Deleting a `[dotfiles]` entry leaves its target in place.** Replace it with
  `mode = "absent"` to remove the old file, and delete that entry once every
  device has applied it.
- **`{{ config_root }}` is `$HOME` in the global `~/.config/mise/config.toml`**,
  not `~/.config/mise`. In a `conf.d` package it is the package directory, so
  a hook that runs a package's script belongs in that package, taking
  anything device-specific from a var (as [`packages/macos-desktop`](../packages/macos-desktop)'s hostname
  hook takes `vars.hostname`).
- **`[dotfiles]` `source` paths aren't templated** (unlike `[bootstrap.repos]`
  keys and hook commands, where `{{ vars.* }}` and `{{ config_root }}` work), so
  the Rex theme links spell out the Catppuccin checkout path.
- **`[dotfiles]` entries take no `os` key** (unlike tools and packages): mise
  warns "unknown key" and applies the entry everywhere. A feature that only
  exists on one platform is its own package (`rex`, `zed`, `macos-desktop`),
  which other devices leave out.
- **Moving a dotfile's source breaks the live link until the next apply.**
  The deployed symlink still points at the old path. After moving git or SSH
  files, run `mise dot apply` on those targets right away, or commits stop
  signing and SSH loses its key. Renaming or splitting a package moves every
  source in it: when `base` split into feature packages, `~/.config/zsh/.zshrc`
  dangled and zsh started with no prompt, plugins or history, silently.
  LaunchAgents keep the old path too, inside their plists:
  `mise bootstrap --only macos-launchd-agents` rewrites them (the
  starship-flavor agent kept running a script that no longer existed). After
  any move, `mise dot status` lists every stale link.
- **mise's `bun` deps provider doesn't track workspace members'
  `package.json`** (its pnpm, aube and uv providers do), so `[deps.bun]`
  lists `packages/*/package.json` in `sources`. Setting `sources` replaces the
  defaults rather than adding to them.
- **`mise dot diff` exits non-zero only when rendering fails**, not when
  content differs, which is why the `mise-templates` hk step can use it.
- **Bun canary can't be pinned.** The `canary` release tag is overwritten for
  each build. mise keeps the build it installed;
  `mise install --force github:oven-sh/bun` takes the newest.
- **An aqua package without a GitHub repo can't use `latest`.** aqua lists
  versions from GitHub releases, so `aqua:1password/cli` (zips from
  cache.agilebits.com) fails with "no versions found" until it's pinned
  exactly. The short names (`op`, `1password`) resolve to a `vfox` plugin
  first, which lists versions but leaves no checksums in the lock.
- **`mise lock --global` re-solves conda dependencies.** Adding one tool can
  also move unrelated conda packages; check the lock diff and keep only the
  entry you meant to add.
- **npm 12 blocks install scripts, so a global npm install of Claude Code
  is a stub.** npm 12 (bundled with node 26) runs only the scripts its
  `allowScripts` setting covers, warns and still exits 0. Claude Code's
  `postinstall` is what copies the native binary over the `bin/claude.exe`
  placeholder, so a copy installed or updated with `npm -g` in mise's node
  prefix prints "claude native binary not installed". mise's node `bin` comes
  before the npm backend's on `PATH`, so that stub shadows mise's working
  copy. Topgrade made one: its `node` step (`npm update --location=global`)
  refreshed a stray copy, then its `claude_code` step ran `claude update`
  through it and failed. It worked again whenever no stray copy existed.
  Both steps are off in [`packages/cli-tools`](../packages/cli-tools), Claude
  Code's auto-updater is off in
  [`packages/coding-agents`](../packages/coding-agents), and mise's
  [aube](https://aube.sh) install runs the `postinstall` with Bun. Check with
  `which -a claude`: the only copies should be under
  `installs/npm-anthropic-ai-claude-code` and the shim.
- **`cursor-agent` self-updates escape mise.** Both `cursor-agent update`
  (which Topgrade's `cursor_agent` step ran) and `cursor-agent`'s own
  background auto-updater (2 seconds into any session) install a second copy
  under `~/.local/share/cursor-agent` and write `agent`, `cursor-agent` and a
  `cursor` shim into `~/.local/bin`. The shim only forwards to an IDE `cursor`
  further down PATH, and Cursor.app (renamed Grok Build in 3.32) puts none
  there, so `cursor --version` failed and Topgrade's `cursor` (extensions)
  step reported FAILED. Topgrade's `cursor_agent` step is off in
  [`packages/cli-tools`](../packages/cli-tools), and `cursor-agent`'s
  `postinstall` in [`packages/coding-agents`](../packages/coding-agents) runs
  `cursor-agent set-channel static` (it has no env
  var switch; `"channel": "static"` in `~/.config/cursor/cli-config.json` is
  its built-in auto-update disable). Check with `which -a cursor-agent`: the
  only copies should be under `installs/cursor-agent` and the shim.
- **Plugin hooks can't see mise's shims.** mise drops its shims directory
  from a tool or backend hook's `PATH`, so `openssl` there was macOS's
  LibreSSL, not mise's OpenSSL 3. A tool reaches a hook only through
  `PLUGIN.depends` (or the tool's `depends` option), and only when the config
  declares it; [`packages/mise-sparkle`](../packages/mise-sparkle) lists `conda:openssl` and `openssl`.
- **mise's plugin docs run ahead of the release.** They document
  `file.mkdir` and `file.remove`, which mise 2026.11.12 lacks (it has `stat`,
  `list`, `glob` and `move`); check `crates/vfox/src/lua_mod` at the release
  tag. [`packages/mise-sparkle`](../packages/mise-sparkle) uses `mkdir -p` and
  `rm -rf` through `cmd.exec`.
- **A local `[plugins]` path in a `conf.d` package links itself.** `./` in
  [`packages/mise-sparkle`](../packages/mise-sparkle)'s `[plugins]` resolves to the package directory
  through the `conf.d` link, and mise links it on first use, unlike
  `[bootstrap.plugins]` (above). Renaming the link leaves the old one
  dangling: `mise plugins link --force <name> <new path>` repoints it.
- **`[plugins]` registers a package-manager plugin one run too late.** With
  `zoom = "./"` under `[plugins]` instead of `[bootstrap.plugins]`, mise drops
  the `[bootstrap.packages]` entries of a manager it doesn't know yet as the
  config loads ("unknown bootstrap package manager … ignoring"), and
  `mise bootstrap packages apply --manager zoom` fails with "no packages
  requested". That run links the plugin all the same, so the next one works:
  a fresh machine would need two bootstraps. [`packages/mise-zoom`](../packages/mise-zoom) declares
  `[bootstrap.plugins]` and takes the first-run link instead, like
  [`packages/mise-zed`](../packages/mise-zed).
- **mise's `file.exists` raises for a path under a regular file.** Asked about
  `<file>/Payload/…`, it fails with "Not a directory (os error 20)" rather
  than answering false, and `file.stat` returns nil only for a missing path.
  Check that each parent is a directory first, as [`packages/mise-zoom`](../packages/mise-zoom)'s
  `is_dir` does.
- **`mise install --force` on a backend plugin tool uninstalls first,**
  running `BackendUninstall`, so for a sparkle app the app is removed and
  installed fresh; the replace-in-place path runs only on an upgrade.
- **A sparkle app's lock entry can outlive its feed.** mise records only the
  version for plugin backends (no URL or checksum), and many appcasts list
  only their newest build (Town's does). Once the app ships again, installing
  the locked version on a fresh machine fails with "no longer lists version";
  run `mise upgrade` (or `mise lock`) to move the lock to what the feed has.
- **An un-notarized sparkle app opens with no Gatekeeper prompt.** Gatekeeper
  assesses only quarantined apps, and mise's downloads carry no
  `com.apple.quarantine`, so Nimbus (pinned by `certificate`) launches without
  "Open Anyway" although `spctl --assess` rejects it. The backend's own
  checks are what stand in for Apple's, which is why `certificate` also
  requires `bundle_id` and `ed_key`.
- **`codesign --display` prints `TeamIdentifier=not set`** for an app with no
  Team ID; a `%w+` match reads that as the Team ID "not".
- **`mise install <tool>` re-locks every tool,** not just the one installed.
  mise re-checks the whole lockfile (706 platform entries for the device's),
  downloading artifacts for provenance and re-solving conda dependencies as
  `mise lock --global` does, even when the tool's entry is already locked.
  `mise lock --global <tool>` alone writes only that tool's entry, so after
  an install keep that entry and restore the rest (`git diff` on the lock
  should show nothing else).
- **A repository whose releases are all prereleases lists no versions.**
  `mise ls-remote github:<owner>/<repo>` prints nothing, and `latest` finds
  none, until the tool sets `prerelease = true`. Tags with a prefix other
  than `v` (the OpenCode fork's `fork-v…`) also need `version_prefix`.
- **A release published minutes ago is invisible to `latest` twice over.**
  mise's versions host hasn't indexed it yet, and the 24-hour release age
  hides it once it has. To take a fresh fork nightly now, read GitHub
  directly and shorten the age for that one command:
  `MISE_USE_VERSIONS_HOST=0 mise lock --global --bump --minimum-release-age 1m <tool>`,
  then `mise install <tool>`. Locking the version by name
  (`mise lock <tool>@<version>`) doesn't do it: the entry records that
  version as its specifier, so a `latest` request ignores it. `mise
  ls-remote <tool>` names the hidden spec, and `mise upgrade --dry-run` gives
  its release date and when the age lets it through; a tool meant to track
  publish time is excluded by that same spec in
  `minimum_release_age_excludes` (`npm:@scope/name`, not the bare package),
  which `mise upgrade` then takes like any other tool.
- **Deleting a `brew-cask:` entry uninstalls nothing, and `prune` skips a
  cask that sets `appdir`,** as almost every entry here does ("per-cask app
  directories are not supported for pruning"). Add `--force`, after a
  `--dry-run` that names only that cask. A forced prune takes the app, its
  linked binaries and the Caskroom receipt, and nothing else: not the cask's
  `uninstall` steps or `zap` paths, nor the download in mise's cache
  (`system-brew/casks`). A root helper the app registered (`SMAppService`)
  stays loaded in launchd after the app is gone: unregister it from the
  app's own settings first, or unloading it needs root
  (`sudo launchctl bootout system/<label>`).
- **A `cargo:` tool's `install_env` is baked into its build and its binary.**
  Bumping the conda OpenSSL pin from 3.6.5 to 4.1.0 left [`packages/openpgp-card`](../packages/openpgp-card)'s
  `OPENSSL_DIR` and rpath naming 3.6.5: the rebuild died in openssl-sys
  ("OpenSSL include directory does not exist"), and the already-installed `sq`
  died at launch ("Library not loaded: @rpath/libssl.3.dylib"). Nothing
  cross-checks the two. The pin and both paths now derive from one `[vars]`
  value, and the conda layout (`installs/<name>/<version>`) is a fixed shape to
  build them from. Nothing rebuilds `sq` when OpenSSL moves (mise records no
  fingerprint of `install_env` and has no dependency edge between tools), so
  hk's `sq-runs` step launches it under `--slow`: dyld resolves the rpath before
  `main()`, which is what notices a binary left without its libraries.
- **mise can't install a `mas:` package with mas 7.** mise runs
  `mas install` as your user and never through sudo, and mas 7 needs root
  to install (its help says so; mise's docs still say mas needs no sudo). A
  missing `mas:` entry fails the packages phase, so install it once by hand
  with `sudo "$(mise which mas)" get <id>`. `get` also claims a free app the
  Apple Account doesn't have yet; `install` doesn't. Once the app is there,
  mise sees it as installed and the App Store updates it.

## macOS

- **GNU tools shadow the BSD ones.** `sed`, `stat`, `date`, `find`, `tar`
  and the rest resolve to mise's GNU builds, so BSD-only flags (`sed -i ''`,
  `stat -f`, `date -j`) fail. Call `/usr/bin/<tool>` when something needs the
  macOS copy.
- **Trackpad preferences take effect at login,** not when written. The
  post-defaults hook runs `activateSettings -u`, an undocumented helper in
  SystemAdministration.framework, to apply them live. If a macOS update removes
  it, the hook fails loudly.
- **Tap to click needs a per-host flag** (`com.apple.mouse.tapBehavior`) as well
  as mise's `tap_to_click` key, matching what System Settings writes.
- **Accessibility preferences need Full Disk Access to write.** macOS protects
  `com.apple.universalaccess` (Control-scroll zoom in [`packages/macos-desktop`](../packages/macos-desktop)).
  Any app can read it, so `mise bootstrap macos defaults status` works
  everywhere, but a write from an app without Full Disk Access is refused, and
  mise says only "failed to synchronize macOS preference domain
  com.apple.universalaccess". That error stops bootstrap at macOS defaults,
  before the post-defaults hook, the LaunchAgents and the tools. Run bootstrap
  from a terminal that has Full Disk Access (System Settings > Privacy &
  Security). mise skips a preference that already matches, so once the values
  are set, later runs work from any app.
- **Control-scroll zoom is four preferences and a notification.** System
  Settings writes `closeViewScrollWheelToggle` and
  `closeViewScrollWheelModifiersInt` to `com.apple.universalaccess` and
  `HIDScrollZoomModifierMask` to both trackpad domains, then posts the
  distributed notification
  `UniversalAccessDomainCloseViewSettingsDidChangeNotification`. Writing only
  the two `com.apple.universalaccess` keys left a half state: `activateSettings
  -u` set the HID modifier (`HIDScrollZoomModifierMask` in `ioreg -l` turned
  to 262144), but nothing zoomed. The accessibility daemon ignores the writes
  and reacts only to the notification, so the post-defaults hook posts it with
  the payload System Settings sends; the daemon then launches
  `AXVisualSupportAgent` and zoom works without a login.
- **macOS 27 deprecates `hdiutil attach`;** use `diskutil image attach`, whose
  output is the device node followed by tabs.
- **`spctl --verbose=2` is one level of verbosity, not two.** An assessment
  then prints only the `source=` line; the `origin=` line naming the signer
  needs `-vv`. [`packages/mise-zoom`](../packages/mise-zoom) reads an installer package's signer from
  it.
- **Fonts copied from a download keep the quarantine flag,** and `fontd` caches
  stale state. Remove the flag and restart `fontd` (`killall -u "$USER" fontd`).
- **The `$HOME` and `~/.local/bin` guard only warns;** it never deletes.
- **GUI apps see a new `environment.d` variable only after `xdg-env` reruns.**
  The agent publishes to launchd at load, and `mise bootstrap` leaves a loaded
  agent alone, so a variable added later (`GROK_HOME`, `FX_HOME`) never
  reached apps started from the Dock, which kept writing to `$HOME`. Run
  `launchctl kickstart gui/$(id -u)/dev.mise.xdg-env` (or log in again), then
  restart the apps.

## Coding agents and CLIs

- **Antigravity hardcodes `~/.gemini`** (CLI config, conversations, MCP
  servers); no env var or setting moves it, so it's allowlisted. So is
  `~/.antigravity`, which the app's cask lists among its data paths.
- **The Antigravity CLI (`agy`) updates itself** unless
  `AGY_CLI_DISABLE_AUTO_UPDATE=true`, which
  [`packages/coding-agents`](../packages/coding-agents) sets so the mise-locked
  version stays put.
- **The Grok Build CLI (`grok`) defaults to `~/.grok` and updates itself.**
  [`packages/coding-agents`](../packages/coding-agents) sets `GROK_HOME` (under
  `$XDG_DATA_HOME`) and `GROK_DISABLE_AUTOUPDATER=1`. x.ai publishes no
  checksums or signatures for it, so the sha256 in `mise.lock` is the only pin.
- **Pi (`pi`) defaults to `~/.pi/agent` and checks pi.dev for updates.**
  [`packages/coding-agents`](../packages/coding-agents) sets
  `PI_CODING_AGENT_DIR` (under `$XDG_CONFIG_HOME`), `PI_SKIP_VERSION_CHECK=1`
  and `PI_SELF_UPDATE_COMMAND` (so `pi update` runs `mise upgrade`). Its npm
  package moved from `@mariozechner/pi-coding-agent`
  (deprecated) to `@earendil-works/pi-coding-agent`.
- **The [Infisical](https://infisical.com) CLI hardcodes `~/.infisical`** (`os.UserHomeDir()` plus a
  constant; no env var moves it), so it's allowlisted. It checks GitHub for
  new releases and sends telemetry by default; [`packages/secrets`](../packages/secrets) sets
  `INFISICAL_DISABLE_UPDATE_CHECK=1` and `INFISICAL_DISABLE_TELEMETRY=1`. Its
  login goes in the OS keyring (Keychain, Secret Service). If the keyring
  fails, it silently switches to a file vault whose passphrase is stored
  base64-encoded in `~/.infisical/infisical-config.json`, which is no
  protection: check `infisical vault` reports `auto`.
- **Grok Bot is an Anysphere (Cursor) build:** the cask downloads from
  `downloads.cursor.com`, it's signed by Team ID DCNK4UB866 and its bundle ID is
  `com.anysphere.sand`. That's expected, not a supply-chain red flag.

## Git

- **git skips a missing `[include]` silently,** which is what lets
  [`packages/git`](../packages/git) include `~/.config/git/user` unconditionally. It also means a
  device without a user app gets no error, only `useConfigOnly` refusing to
  commit.
- **`origin auth login` (Cursor's Origin CLI) writes HTTPS credential
  helpers into the global Git config,** which is the tracked
  [`packages/git/files/git/config`](../packages/git/files/git/config), pinning the versioned mise install path.
  Git over SSH (`git@origin.cursor.com`, key added with
  `origin ssh-key add`) needs none of it: drop those lines after logging in.

## The YubiKey and OpenPGP

- **The card's KDF mode broke the stock tools:** `openpgp-card-ssh-agent` and
  `oct-git` sent PINs unhashed, so every check failed and burned a retry. Both
  run from patched forks ([upstream issue 5](https://codeberg.org/openpgp-card/ssh-agent/issues/5) on
  `codeberg.org/openpgp-card/ssh-agent`). `oct` itself was always fine.
- **`ssh-add -s` asks for "passphrase for PKCS#11"** but wants the card's user
  PIN.
- **Touches time out after about 15 seconds;** a missed touch looks like
  "agent refused operation" or "signing failed".
- **The SSH agent's LaunchAgent runs the agent binary directly,** not through
  mise, so macOS attributes the background item to the agent.
- **[keys.openpgp.org](https://keys.openpgp.org) links each email to one key:** verifying an address on a
  new key removes it from the older key there.
- **`sq --home` needs an absolute path,** and `--name` plus `--email` create two
  separate identities; use `--userid "Name <address>"`.

## Zed

- **Zed's disk image contains a license agreement** (Zed's General Terms of
  Service). `diskutil image attach` stops to ask on stdin before accepting it
  and has no flag to skip the question; with no input it fails with
  "Operation canceled". The plugin pipes `y` into it.
- **Zed's CLI has no link without the cask.** The app bundles it at
  `Contents/MacOS/cli`; [`packages/zed`](../packages/zed) links it to `~/.local/bin/zed`.
- **Zed's update feed has no schema.** The plugin validates the
  `ReleaseAsset { version, url }` shape taken from Zed's open-source updater.
- **`lsp.<id>.binary.path` drops the adapter's arguments.** Repeat them in
  `binary.arguments` (`lsp` for tombi, `server` for rumdl, `--lsp` for
  Oxlint and Oxfmt, `--stdio` for yaml-language-server, `--lsp --stdio` for
  `tsrs`).
- **`auto_install_extensions` works only in user settings;** a project's
  [`.zed/settings.json`](../.zed/settings.json) ignores it.
- **Extensions ignore `ignore_system_version`,** and some (tsgo,
  typescript-language-server) never look on `PATH`. Only `binary.path`
  reliably selects mise's copy.
- **Zed shows diagnostics only from language servers.** A linter without
  one (selene, yamllint, SwiftLint) needs a server around it: [`packages/zed-efm`](../packages/zed-efm)
  runs [efm-langserver](https://github.com/mattn/efm-langserver).
- **An external formatter's exit code must be 0.** `pkl format -` exits 11
  whenever it changes something, which Zed reports as a failed format; Pkl
  formats through pkl-lsp instead, which uses the same formatter.
- **Zed has no zsh language;** `zshrc`, `zprofile` and `zshenv` are Shell
  Script, so bash-language-server runs ShellCheck on them as bash (it skips
  only `*.zsh` files and zsh shebangs). They start with
  `# shellcheck disable=all`.
- **`binary.arguments` are passed as-is, with no shell,** so `~` isn't
  expanded there; the jar-based Pkl server starts through `sh -c`.

## Zoom

- **Zoom ships only installer packages, and its installer does more than
  copy the app.** Run as root, which is how mise's `brew-cask` runs any
  `.pkg` (`sudo installer -target /`; `appdir` doesn't apply), its scripts
  add a root update helper (`us.zoom.ZoomDaemon`, a LaunchDaemon) and launch
  Zoom. The package also allows a per-user install (`installer -dominfo`
  lists `CurrentUserHomeDirectory`), but the app bundle in its payload is
  complete and notarized on its own, so [`packages/mise-zoom`](../packages/mise-zoom)'s plugin installs
  that and never runs the installer.
- **The app alone doesn't register Zoom's background updater.** Only the
  installer's postinstall script does, by running
  `ZoomUpdater --async_install` from inside the bundle; after a first launch
  of the bare app there were no agents. The plugin runs that command itself.
  It returns at once and registers from a launchd job of its own, so the
  plugin waits for the agent to appear. There are two, in
  `~/Library/LaunchAgents` and pointing into the app:
  `us.zoom.updater.gui.<uid>` (an update check every hour) and
  `us.zoom.updater.gui.<uid>.login.check` (one at login).
- **Unregister the updater before deleting Zoom.** The plugin has no
  uninstall hook. Run `ZoomUpdater --uninstall` from inside the bundle first
  (it removes both agents, and prints a harmless "Could not find service
  us.zoom.updater"); deleting the app alone leaves agents that point at
  nothing. While the app stays, the next `mise bootstrap` registers the
  updater again.
- **Zoom's download endpoint serves one build.**
  `zoom.us/client/latest/zoomusInstallerFull.pkg` redirects to the newest
  build on `cdn.zoom.us` (Intel's, unless the query says `archType=arm64`).
  There is no version list and no published checksum, so the plugin can't pin
  a version and trusts the signatures.
- **Zoom needs no `home_allow` entry.** A first launch, not signed in, left
  nothing in `$HOME` (its state is under `~/Library`); the `~/.zoomus` in
  Homebrew's cask is from old builds.

## Neovim

- **Catppuccin's README says `:Rocks install catppuccin.nvim`, but no such
  rock exists.** The `catppuccin` rock on luarocks.org is the plain Lua
  palette library. The theme comes from git through rocks-git.nvim.
- **Catppuccin follows the macOS appearance with no extra code under Rex.**
  Neovim reads the background over OSC 11 at startup, and on a DEC mode 2031
  theme report (which Rex supports) it asks again. Changing `background`
  reloads the color scheme, and Catppuccin's `flavour = "auto"` picks Latte
  or Frappé.
- **A project's `.nvim.lua` runs before plugins load.** exrc is sourced
  right after `init.lua`, while rocks.nvim's plugins live in `pack/*/opt` and
  load later, so `require("conform")` fails there. `.nvim.lua` sets `vim.g`
  tables that the plugins' configs read when they load.
- **nvim-lint runs a linter that sets `env` with that env alone** (plus
  `PATH`), so SwiftLint without `HOME` fails through mise's shims. The
  override starts from `vim.fn.environ()`.
- **nvim-lspconfig's `tsc` config finds only `tsc` and `tsgo`** (its
  `root_dir` probes them for TypeScript 7), so tsrs gets a config of its own.
- **conform.nvim 9.1.0, the newest rock, predates its Oxfmt, Pkl and rumdl
  formatters;** `.nvim.lua` defines Oxfmt's, and Pkl and Markdown format
  through their servers. Its built-in stylua already passes
  `--respect-ignores`.
- **rocks-treesitter.nvim highlights nothing by default.** `auto_highlight`
  defaults to an empty list; `rocks.toml` sets it to `"all"`.
- **Some parser rocks always build from source.** Those with no prebuilt
  binary for the platform (Pkl) or that depend on one (JSONC pulls an older
  JSON, TypeScript and JavaScript share `tree-sitter-ecma`) need the
  tree-sitter CLI, which runs `tree-sitter build` with the system C compiler.
  Without it, `:Rocks sync` fails with "'tree-sitter CLI' is not installed".
- **LuaRocks probes `PATH` for `luajit` when `variables.LUA` is unset.** A
  mise shim for a tool only a project config declares answers with "No
  version is set for shim" and the build fails. `init.lua` sets the
  interpreter by path.
- **An exact `conda:lua` 5.1.5 pin got bumped to 5.5 twice,** comment or not,
  and pruning then removed the 5.1.5 install, so LuaRocks found no
  interpreter. packages/neovim uses `conda:luajit` at `latest` instead: every
  LuaJIT release keeps the Lua 5.1 ABI, so there's nothing to bump. The
  failure never showed inside the checkout, whose [`mise.toml`](../mise.toml) puts LuaJIT on
  `PATH` for LuaRocks to fall back on: check Neovim's startup from `~`.
- **Neovim isn't always started with mise on `PATH`.** A GUI or launchd
  launcher, or an absolute path from a bare shell, leaves `exepath("luarocks")`
  empty, and rocks.nvim fails every start with "Failed to invoke luarocks".
  `init.lua` finds LuaRocks and LuaJIT by their mise install paths.
- **rocks.nvim's tree has its own `luarocks` wrapper,** first on Neovim's
  `PATH` (rocks.nvim prepends `<rocks_path>/bin`). It's the `luarocks` rock
  rocks.nvim depends on, and its script embeds the interpreter and LuaRocks
  install it was built with, so it dies when either is removed. Reinstall it
  with the tree's config:
  `LUAROCKS_CONFIG=~/.local/share/nvim/rocks/luarocks-config.lua luarocks
  --lua-version=5.1 --tree=~/.local/share/nvim/rocks install --force luarocks`.
- **`:Rocks sync` doesn't always pick up a new git plugin on startup.**
  Auto-sync runs only when a declared plugin is missing at startup, and a
  rocks-git.nvim entry may need an explicit `:Rocks sync`.
- **nvim-treesitter-textobjects' queries trail some grammars.** Its zsh query
  matches numbers as digit-only `word` nodes, but the zsh grammar now parses
  them as `number` nodes; packages/neovim's coverage test caught it.
- **pkl-lsp formats the file on disk when the buffer changed before it
  started.** It's a JVM server and takes a second or two to start; edits
  made meanwhile are ignored, so format on save reverted them. The
  repository's `.nvim.lua` formats Pkl with `pkl format -` instead, which
  exits 11 when it changed something.
- **SwiftLint can't format from stdin.** `swiftlint lint --use-stdin --fix`
  prints nothing, and with `--format` it prints only when it changed
  something, so conform would empty a clean buffer. It runs as a linter
  (nvim-lint) only; swift-format formats.
- **Neovim has no `kind-eq?` predicate** (it's nvim-treesitter's). A query
  using it loads, then errors with "No handler for not-kind-eq?" when matched.
  `.tsqueryrc.json` allowlists only the predicates Neovim itself provides.

## Rex

- **`rex do client.*` actions need Remote Control** (Settings > General >
  Client Info; the `rex.client.remoteControl` preference). Without it Rex.app
  refuses every client action.
- **`client.theme.import` names the theme after its file** and adds a new copy
  on every call; "Imported Theme" when the file name looks generic, such as
  `catppuccin-latte.conf`. There is no action to list, rename or delete themes:
  remove strays in Settings > Themes. Selecting a missing theme by name fails
  with error code `invalid_value` (status 500, not in the documented code
  table), which is how the hook knows to import.
- **`client.list` includes CLI connections too**, without an `info` field;
  filter with `kinds: ["app"]` for Rex.app.
- **Bun's WebSocket reaches a Unix socket only as
  `ws+unix:///path/to/server.sock:/api/control`**: the `:` before the request
  path is required.
- **Bun percent-encodes a `ws+unix://` path and connects to that literal
  name**, so a socket path with a space (Rex.app's, under `~/Library/Application
  Support/rex`) fails to open. rex-sdk avoids `ws+unix:` URLs: it opens the
  socket with `node:net` and hands it to `ws` through `createConnection`.
- **`$REX_SERVER` is a percent-encoded URL** (`unix:///…/Application%20Support/…`)
  in Rex terminals; decode it as a URL, don't strip the scheme.
- **Rex.app's server and the `rex` CLI's default differ.** Rex.app listens on
  `~/Library/Application Support/rex/server.sock`; outside a Rex terminal the CLI
  uses `$XDG_RUNTIME_DIR/rex/server.sock` and auto-starts a separate, empty server
  there (`--autostart=false` prevents it).
- **rex-sdk's `exports` name its source only under the `bun` condition.**
  Bun picks it; TypeScript (tsrs) ignores it unless `customConditions:
  ["bun"]` is set, as the root tsconfig does, and otherwise can't resolve the
  package at all (a git dependency's `dist/` is never built). Bun blocks the
  package's `prepare` script, which is harmless.

## TypeScript

- **Oxlint follows the device's `conf.d` symlinks** into the packages and
  lints those files twice; [`.oxlintrc.json`](../.oxlintrc.json) ignores
  `apps/*/mise-config/conf.d/**`.
- **Oxfmt, like Prettier, keeps some line breaks from its input,** so
  formatting another formatter's output isn't byte-identical to formatting
  fresh code. Regenerate generated files rather than reformatting them.
- **Every tsrs release is a semver prerelease** (`7.1.0-beta.tsrs5`), so mise's
  `latest` finds none; it is pinned exactly, which skips the 24-hour release
  age. Oxlint finds `tsrs-lint` on `PATH` on its own, and says "Failed to find
  type-aware linter executable" when neither it nor oxlint-tsgolint is there.
- **A new Oxlint can outrun the pinned tsrs.** Oxlint tracks `latest` and
  sends tsrs-lint the type-aware rules its categories enable, so a release
  that adds one fails every file with `Error running tsgolint: ... unknown
  rule: <name>` until tsrs ships it (Oxlint 1.95.0 added
  `no-unsafe-class-instance-assignment`, which tsrs4 lacked). Bump the tsrs
  pin to a release that has the rule, rather than turning the rule off.
- **Oxlint's `RuleTester` refuses Bun** ("not supported on … other
  runtimes"): it needs Node's raw-transfer parser. The plugin's rule tests
  run under `node --test`, and `bun test` skips them with
  `--path-ignore-patterns`.

## Effect

- **`effect/cli` boolean flags are required** unless given
  `Flag.withDefault(false)`.
- **Importing Effect's `String` (or `Array`, `Record`) shadows the
  global,** so `String(value)` stops compiling in that module. Import it only
  where the global isn't called.
- **`Effect.reduce` takes its starting value as a function** (`() => zero`),
  unlike `Array.prototype.reduce`.
- **`Array.filterMap` takes a `Result`-returning filter in Effect 4,** not an
  `Option`-returning function; `filter` then `map` is usually clearer.

## Sequoia and the Secure Enclave

- **Sequoia's key store backends are compiled in.** `sequoia-keystore`
  registers each one behind a Cargo feature (`src/server/backend.rs`), and
  `sq` 1.5 enables only the defaults (soft keys, gpg-agent): not even the
  OpenPGP card backend. A new backend means building `sq` against a key
  store that registers it.
- **`sq` 1.5.0 has no release tag.** The release is commit `5dcf8fff`
  ("tool: Release v1.5.0") in `sequoia-sq`.
- **Cargo fetches a Git dependency before applying a `[patch]` for it,** so
  patching a not-yet-published repository to a local path fails. Use a path
  dependency until the repository exists.
- **The key store's signer accepts any hash,** so `sq` hands the backend
  SHA-512 digests. ECDSA on P-256 signs the leftmost 256 bits of a longer
  digest (FIPS 186-5), which is what the backend does.
- **swift-rs can't find a library SwiftPM built.** SwiftPM's build system
  (the default since Swift 6.3) writes `out/Products/<Configuration>`, and
  swift-rs 1.0.9 looks there only when `xcodebuild` reports Xcode 27, which
  the Command Line Tools can't. [`sequoia-secure-enclave`](../packages/sequoia-secure-enclave)'s [`build.rs`](../packages/sequoia-secure-enclave/build.rs) adds
  the directory itself.
- **CryptoKit signs only digests it computed itself,** having no public
  initializer for its digest types. A type of your own that conforms to
  `Digest` is accepted, which lets the Secure Enclave sign a digest OpenPGP
  computed.

## Linters and formatters

- **v8r ignores `# yaml-language-server: $schema=` comments;** a YAML file
  SchemaStore doesn't match needs an entry in [`.config/v8rrc.yml`](../.config/v8rrc.yml)'s catalog.
- **efm-langserver lints nothing on open unless `lint-after-open` is set,**
  and logs only "lint for LanguageID not supported".
- **osv-scanner flags crates that are never built.** It reads `Cargo.lock`,
  which lists every target's dependencies, so a `wasm32`-only dependency
  shows up; cargo-deny checks only the targets in `deny.toml`.
- **EmmyLua reads [`.emmyrc.json`](../.emmyrc.json),** not `.emmyrc.lua` (the
  old file was silently ignored).
- **EmmyLua's `ignoreGlobs` match files, relative to their workspace root.**
  `packages/mise-sparkle/lib/distilled/**` and `ignoreDir` both had no effect;
  `**/distilled/**/*.lua` works, because `packages/mise-sparkle/lib` is itself a
  workspace root.
- **macOS's `openssl` is LibreSSL 3.3, which can't verify Ed25519**
  (`pkeyutl` has no `-rawin`); Sparkle signatures need OpenSSL 3.
- **selene breaks on a std file named `mise`,** hence `mise_plugin.yml`.
- **yamlfmt strips `---` by default** while strict yamllint requires it;
  [`.config/yamlfmt.yaml`](../.config/yamlfmt.yaml) keeps it.
- **tombi reorders whole TOML sections** into the schema's order, moving their
  comments with them.
- **editorconfig-checker wants indentation in multiples of 2,** which Markdown
  list continuations (3 spaces under `1.`) break; it's turned off for `*.md`.
- **typos reads hex groups as words.** It took the first of the fingerprint
  groups `6AFE 3D52` for a misspelling of "SAFE", and its autofix (`hk fix`,
  pre-commit) rewrites the fingerprint and exits 0. [`.typos.toml`](../.typos.toml) ignores runs
  of two or more four-digit hex groups; a group quoted alone is still checked.
- **Fixers must not touch generated lock directories.**
  [`mise.lock`](../mise.lock) pins `.mise/locks/` and a device's `locks/` by
  digest, so [`.config/hk.pkl`](../.config/hk.pkl) excludes them from every
  step; [`.typos.toml`](../.typos.toml) repeats the list.
- **Oxc's linter crate isn't on crates.io.** `oxc_linter` is
  `publish = false`, while `oxc_napi`, `oxc_parser` and the other core crates
  are published. [`packages/oxlint-effect`](../packages/oxlint-effect) takes every Oxc crate from the
  repository at one commit so their types agree.
- **selene silently ignores lint names it doesn't know** in `selene.toml`'s
  `[lints]`, so a typo there turns nothing on. Check a new name against
  selene's lint list.
- **tombi reads a first-line comment starting `# tombi:` as a directive** and
  fails to parse it. Don't open a TOML file's comment with the tool's name.
- **v8r can't check a schema against its metaschema** (its Ajv preloads the
  metaschemas and refuses the duplicate), and exits 98 when every file passed
  is ignored. So `*.schema.json` goes to Sourcemeta's `jsonschema` instead, and
  the schema-less files are excluded in `.config/hk.pkl`, not in a `.v8rignore`.
- **Sourcemeta's `jsonschema fmt` and Oxfmt disagree on JSON layout** (keyword
  order, array spacing). Editors can't choose a formatter by file name, so
  Oxfmt formats `*.schema.json` too and `jsonschema fmt` isn't run;
  `jsonschema lint --fix` leaves Oxfmt's layout alone.
- **Clippy's `multiple_crate_versions` counts every target,** while cargo-deny
  checks only the one this crate is built for. Duplicates are cargo-deny's job
  ([`.config/deny.toml`](../.config/deny.toml), a reason per skip), so that lint
  is allowed in [`Cargo.toml`](../Cargo.toml).
- **A git dependency without a `version` is a wildcard to cargo-deny.** Each
  Oxc crate states its exact version next to its `rev`; Cargo checks the two
  agree.

## Shell

- **Starship has no include directive and no light/dark detection.** Each
  config names one fixed `palette`, so the shared settings are rendered into
  one file per flavor. Starship re-reads `$STARSHIP_CONFIG` on every prompt, so
  pointing it through a symlink that changes takes effect at the next prompt (a
  prompt already drawn keeps its colors).
- **fzf-tab drops `$FZF_DEFAULT_OPTS` but not `$FZF_DEFAULT_OPTS_FILE`.** It
  runs fzf with `FZF_DEFAULT_OPTS` emptied unless its `use-fzf-default-opts`
  style is on, and leaves the options file alone, so colors set there reach the
  completion menu with no `zstyle`.
- **mise never removes a LaunchAgent that left the config.** Renaming one
  (starship-flavor became catppuccin-flavor) leaves the old agent loaded and
  its plist in place: `launchctl bootout gui/$UID/dev.mise.<name>`, then delete
  `~/Library/LaunchAgents/dev.mise.<name>.plist`.
- **`AppleInterfaceStyle` is unreliable with Appearance set to Auto.** macOS
  writes `AppleInterfaceStyle = Dark` only for a manual Dark choice, so
  `defaults read -g AppleInterfaceStyle` reports light even while the Mac is
  dark. Ask AppKit instead (`NSApp.effectiveAppearance`, as dark-notify does)
  or System Events (`darkMode`, but ~114 ms).
- **On macOS `/home` is an autofs mount:** any stat of a path under it, even a
  `(N)` glob for a directory that doesn't exist, costs ~15 ms. `path.zsh`
  probes the Linuxbrew prefix only on Linux.
- **New completions can take a day to appear.** `compinit -C` trusts the dump
  until it is 24 hours old, or (for the generated tool completions) until
  their directory is newer than it. Run `rm ~/.cache/zsh/zcompdump*` to pick
  up other new completions immediately. Likewise, `rm -r ~/.cache/zsh/init`
  forces the cached tool init scripts to regenerate.
- **compinit reads `#compdef` only on a file's first line.** `pip completion
  --zsh` prints a blank line and a comment first, so the file would never
  register; the completions generator drops leading blank and comment lines.
  A script written to be sourced, like `fx completion zsh`, opens with a
  comment, defines `_fx` and binds it with a `compdef` call at the end, so
  its declaration sets `sourced = true`: the generator writes the header and
  calls the function, since compinit's first invocation would otherwise only
  define it, completing on the Tab after. A shipped `bashcompinit` script
  like `gcloud`'s `completion.zsh.inc` sets `bashcompinit = true` for the
  same reason: it registers via `complete` (guarded against re-running
  `compinit`), and the wrapper dispatches `_comps[<cmd>]` once so the first
  Tab completes too. One that runs `compinit` unconditionally
  (`pkl shell-completion zsh`) can't be autoloaded at all.
- **Sheldon's `fpath` plugins prepend themselves** when `sheldon source` runs,
  ahead of anything `.zshrc` put first; `.zshrc` re-prepends the generated
  completions after it.
- **mise's activation wraps some completion functions** (`_hk` becomes a stub
  that calls the original), so `autoload +X _hk` fails with the function
  already defined. Completion still works.
- **Completion patterns need `extendedglob` to match.** Many of zsh's own
  completions register patterns (`python[0-9.]#`, `pip[0-9.]#`) in
  `_postpatcomps`, not commands in `_comps`; an audit that tests commands
  against those patterns without `setopt extendedglob` reports them missing.
- **The background generators run your tools.** After a `mise.lock` change,
  any new shell (the Claude app's included) reruns the completion and man
  page generators, which run commands for their output. Neodisk, declared as
  a `github:` tool, put its app executable on `PATH`, and help2man's
  `Neodisk --help` opened its window several times a day; GUI apps install
  as casks (or `macos-app:` packages) into `~/Applications` instead, never
  on `PATH`. `_YKMAN_COMPLETE=zsh_source ykman` opens the smartcard reader,
  flashing the YubiKey, so printed completions rerun only when the command's
  resolved file changes, and help2man failures are cached per version.
  tccd's `AUTHREQ_ATTRIBUTION` lines in `log show` name the process
  responsible for launching an app.
- **One `KEYTIMEOUT` serves two opposite needs in vi mode.** Escape in
  insert mode waits that long for a key that would make it an Alt sequence
  (Escape then `c` within it runs fzf's Alt-C), so it wants to be short; `cs`,
  `ds` and `ys` wait as long to be told from `c`, `d` and `y`, so it wants to
  be long. `.zshrc` sets it per keymap when the mode changes.
- **zsh-defer runs each task inside a function with `LOCAL_OPTIONS`.** A
  deferred script's `setopt` and any `typeset` without `-g` stay local to
  it. Check a script for both before adding it to the queue. Each task also
  re-runs precmd hooks and redraws the prompt unless queued with `-mp`, which
  costs a Starship fork per task.
- **A plugin that sets itself up in a precmd hook stays inert under `-mp`**
  until the queue's last task runs the hooks. zsh-autosuggestions binds its
  widgets that way, so `plugins.toml` queues `_zsh_autosuggest_start` itself,
  right after the plugin and ahead of the highlighter.
- **zsh-autosuggestions rebinds every widget on each precmd** unless
  `ZSH_AUTOSUGGEST_MANUAL_REBIND` is set. Once the highlighter has wrapped
  widgets it already bound, that rebind adds a second layer and every
  suggestion is fetched twice. With the variable set, widgets defined later
  (fzf's, Atuin's) are never bound, and a suggestion stays on screen after
  one replaces the buffer; `.zshrc` binds those once, at the end of the queue.
- **Atuin's zsh init makes zsh-autosuggestions fork `atuin search` per key.**
  It prepends an `atuin` strategy, and the plugin fetches asynchronously by
  default, so each key typed costs a subshell plus Atuin (~15-20 ms, and
  ~250 ms while another shell writes the history database) before a
  suggestion shows. `.zshrc` resets the strategy to `history` and fetches
  synchronously (under 0.1 ms).
- **Profiling zsh through a pty needs a fast reader.** macOS ptys buffer
  about 1 KB, so a shell whose output isn't read blocks on its next write.
  A driver polling every 100 ms made the highlighter look like 150 ms (it is
  14) and the first prompt 60 ms late. Poll every millisecond. A wrapper
  `ZDOTDIR` that adds probes must point back at the real one while it sources
  `.zprofile`, which finds `path.zsh` through it: otherwise `PATH` keeps
  path_helper's order, the mise activation cache never matches, and tools
  resolve to `/usr/bin`.
- **macOS's `path_helper` reorders `MANPATH` too.** In a login shell,
  `/etc/zprofile` puts `/etc/manpaths`' directories (`/usr/share/man`,
  `/usr/local/share/man`) ahead of a `MANPATH` set earlier, so `man ssh`
  showed the system's page over the mise tools' (`$XDG_CACHE_HOME/man`).
  `.zprofile` drops them again when `MANPATH` has an empty entry, which
  keeps `man`'s own search path, and those directories with it.
- **The first fork outside `$(...)` in the deferred queue re-renders the
  prompt** (a Starship fork, ~8 ms): zsh hands the terminal over, then redraws.
  It happens once per queue, at whichever task forks first (Atuin's
  background index job now), so removing one such fork only moves it.
- **The mise activation caches trust mise to notice changes.** The script
  is keyed on `PATH` and rebuilt when `mise.lock` or the mise binary is
  newer; the environment is keyed on the directory and `PATH` (a hash in
  the file names, a test inside). Neither is used in a shell that inherits
  mise state. An edited config is caught by mise's unforced `hook-env`,
  not by the cache. One environment file per directory and `PATH` a shell
  has started with accumulates under `$XDG_CACHE_HOME/zsh/init`; deleting
  them is always safe.
- **`mise activate` touches mise's data directory** (`~/.local/share/mise`)
  so that every shell's next `hook-env` recomputes. Every plain activation
  (a nested shell, a new `PATH`) therefore makes each cached environment
  stale once: the next shell there is corrected by mise at full cost, and the
  one after rewrites the cache. `mise hook-env --force` doesn't touch it,
  which is why only that is used to rebuild. `MISE_TRACE=1 mise hook-env`
  names the file it found modified.
- **A mise shim costs ~65 ms per command,** and whatever draws before mise
  activates pays it. Starship runs `git` and each detected runtime
  (`bun --version`) on every prompt, so the first prompt in a repository took
  ~130 ms through shims against ~30 ms. `.zshrc` lends that prompt the cached
  `PATH` (`_universe_mise_path_borrow`). `starship timings` shows the split;
  its `directory` time includes gitoxide running `git config` to find git's
  system config (~14 ms with the real git).
- **`$commands` hashes every directory on `PATH`** on first use (~2 ms) and
  again after `PATH` changes. `${name:c}` looks up one command without it.
- **`compdef` is unavailable until the deferred compinit runs,** so code in
  `.zshrc` or `.zshrc.local` that calls it must be queued too.
- **zsh doesn't word-split variables,** so a file list kept in a variable needs
  to be an array.
- **zsh reads `$var:r` as a modifier** (strip extension), so a `git push`
  refspec like `"$ref:refs/heads/main"` breaks; write `${ref}` when a colon
  follows the name.
- **A zsh that inherits `ZDOTDIR` skips `~/.zshenv`:** it reads
  `$ZDOTDIR/.zshenv` instead, so a nested shell whose parent rewrote `PATH`
  never ran `path.zsh` again. The file is linked at both paths.
- **The Claude desktop app reads the login shell's environment once, at
  launch** (`zsh -l -i -c 'env -0'`, 4-second timeout), and keeps it until it
  quits. Claude Code then re-exports that `PATH` before every command, after
  `.zshenv` has run. Sessions from an app that predates a `PATH` change find no
  mise tools: restart the app.

## Tangram

- **`tg server start` dynamically loads `liblzma.5` at runtime on macOS.** Root
  [`mise.toml`](../mise.toml) pins `conda:xz-tools`, and
  [`packages/tangram/src/client.ts`](../packages/tangram/src/client.ts) passes
  `DYLD_LIBRARY_PATH` (or `LD_LIBRARY_PATH` on Linux) pointing at its `lib/`
  when starting the daemon.
- **`tg check` executes any `export const check` target with zero arguments,**
  so every boundary `tangram.ts` defaults `check(tools = {})` (keeping
  `tg check --locked .` hermetic even on an empty ephemeral `/tmp` server) while
  `export default` runs `check(defaultCheckTools)` for zero-arg
  `tg --no-remotes build --no-lock .`.
- **`tg.File.withId` inside a module fails verification search without a
  token.** Local tool injection uses relative `import ... with { type: "file" }`
  from gitignored `packages/tangram/src/generated/bin/` (staged by
  [`packages/tangram/scripts/build-tools.ts`](../packages/tangram/scripts/build-tools.ts)),
  and `checkPackage` calls `checkFilesEffect` directly rather than nesting a
  second `tg.build` hop.
- **Tangram's JS isolate lacks Web APIs `Effect` assumes** (`TextEncoder`,
  `TextDecoder`, `queueMicrotask`), which
  [`packages/tangram/src/tangram-shim.ts`](../packages/tangram/src/tangram-shim.ts)
  shims over `tg.encoding.utf8` and `Promise.resolve().then`.
- **Headless Chromium (`mmdc`) times out inside Tangram's macOS Seatbelt
  sandbox** (even with `--no-sandbox`, macOS Seatbelt blocks Chromium's
  DevTools WebSocket bootstrap). Mermaid diagram checks run on the host via
  [`.config/hk.pkl`](../.config/hk.pkl); `checkMermaidMarkdown` remains
  available for Linux sandboxes.
- **Tangram's macOS Seatbelt sandbox blocks arbitrary host binaries** (such as
  `/bin/echo`, `/usr/bin/true`, `tar`/`zip`, and host `mise` lookups). Pure
  `bun test` and `node --test` suites run sandboxed in Tangram, while the small
  explicit allowlist of host-tool tests stays on the host in
  [`packages/tangram/scripts/tg-graph.ts`](../packages/tangram/scripts/tg-graph.ts)
  rather than smuggling host toolchains into the sandbox.
