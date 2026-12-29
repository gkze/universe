# coding-agents

Coding-agent command-line tools and desktop apps.

## What it provides

- **CLIs:** Claude Code, OpenAI Codex, [Pi](https://pi.dev), Pine (a reactive agent daemon
  built on Pi), [OpenCode](https://github.com/anomalyco/opencode), Vercel Labs' fx, xAI's Grok Build,
  Meta's Muse Code, Google's Antigravity (`agy`), GitHub Copilot CLI, Amp,
  Factory's Droid, Cursor's Origin CLI (`origin`, for Git
  hosting at `origin.cursor.com`) and [Tembo](https://www.tembo.io)'s CLI
  (`tembo`, pairs this machine as a device for its cloud agents) (`http:`
  tools reading their newest version from each vendor's installer),
  [CodeGraff](https://codegraff.com)'s `graff` CLI (Zig; GitHub release
  tarballs), and
  Omnigent (`omnigent` and `omni`, a
  meta-harness that drives the agent CLIs above; from PyPI, on its own Python
  3.13). The npm ones install through [mise](https://mise.jdx.dev)'s embedded [aube](https://aube.sh), with npm
  provenance verified, on Node. Nanocode is built from Git at a pinned commit.
- **Terminal and app themes.** [mise](mise.toml) links the Catppuccin Latte and
  Frappé custom themes for Claude Code (`$CLAUDE_CONFIG_DIR/themes/catppuccin-{latte,frappe}.json`,
  switched dynamically by [catppuccin](../catppuccin)), links the pinned
  [Catppuccin themes for Pi](https://github.com/otahontas/pi-coding-agent-catppuccin)
  and merges only the [theme setting](files/pi/settings.json). Pi chooses
  Latte or Frappé from the terminal background. For CodeGraff desktop, it
  links the [Catppuccin Frappé theme library](files/codegraff/theme-library.json)
  and merges [system appearance and theme selection](files/codegraff/nano-ui-settings.json)
  (built-in Latte for light, custom Frappé for dark).
- **Apps (macOS, in `~/Applications`):** ChatGPT, Antigravity,
  [GitHub Copilot](https://github.com/github/app) (shares `COPILOT_HOME` with
  the CLI), Grok Bot, Grok Build, Amp, Factory,
  Aside (which installs its own `aside` CLI), Devin,
  bb and Codync (from its vendor's tap; links its `codync-host` CLI) through casks;
  Capy, [T3 Code Nightly](https://github.com/pingdotgg/t3code),
  [Pine](https://github.com/pmndre/pine) (whose
  cask lives in a tap mise can't name), Omnigent, Tembo, and
  [CodeGraff](https://github.com/justrach/nanoharness) hash-pinned as
  `macos-app:` entries. Each entry records its Team ID and how it updates.
- **Environment** ([`files/environment.d/20-coding-agents.conf`](files/environment.d/20-coding-agents.conf)):
  [XDG](https://specifications.freedesktop.org/basedir-spec/latest/) locations where a tool supports them, and self-updaters off for
  mise-installed CLIs.
- **Zsh completions** for agent CLIs in
  [`completions.toml`](completions.toml) (fx's is written for sourcing, so its
  declaration sets `sourced = true`).
- **`home_allow_coding_agents`:** the directories these agents hardcode in
  `$HOME`, allowed for [xdg](../xdg)'s guard.
- **`bin_allow_coding_agents`:** the `aside` CLI Aside.app links into
  `~/.local/bin`, allowed for the same guard.

Claude Code's native binary needs its `postinstall`, which aube skips, so [Bun](https://bun.sh)
(from [runtimes](../runtimes)) runs it; see the comment in
[`mise.toml`](mise.toml).
