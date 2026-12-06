# coding-agents

Coding-agent command-line tools and desktop apps.

## What it provides

- **CLIs:** Claude Code, OpenAI Codex, Pi, Pine (a reactive agent daemon
  built on Pi), Vercel Labs' fx, xAI's Grok Build,
  Meta's Muse Code, Google's Antigravity (`agy`), GitHub Copilot CLI, Cursor
  Agent, Amp, Factory's Droid and Cursor's Origin CLI (`origin`, for Git
  hosting at `origin.cursor.com`) (`http:` tools reading their newest version
  from each vendor's installer), and Omnigent (`omnigent` and `omni`, a
  meta-harness that drives the agent CLIs above; from PyPI, on its own Python
  3.13). The npm ones install through [mise](https://mise.jdx.dev)'s embedded [aube](https://aube.sh), with npm
  provenance verified, on Node. Nanocode is built from Git at a pinned commit.
- **Apps (macOS, in `~/Applications`):** ChatGPT, Antigravity, Grok Bot, Amp,
  Factory, Aside (which installs its own `aside` CLI), Devin, bb and Codync (from
  its vendor's tap; links its `codync-host` CLI) through casks;
  Capy, [T3 Code Nightly](https://github.com/pingdotgg/t3code), Monocode Native,
  [OpenCode (Rune)](https://github.com/anomalyco/opencode-rune),
  [Pine](https://github.com/pmndre/pine) (whose
  cask lives in a tap mise can't name) and Omnigent hash-pinned as
  `macos-app:` entries. Each entry records its Team ID and how it updates.
- **Environment** ([`files/environment.d/20-coding-agents.conf`](files/environment.d/20-coding-agents.conf)):
  [XDG](https://specifications.freedesktop.org/basedir-spec/latest/) locations where a tool supports them, and self-updaters off for
  mise-installed CLIs.
- **Zsh completions** for Codex, fx and Grok, in
  [`completions.toml`](completions.toml) (fx's is written for sourcing, so its
  declaration sets `sourced = true`).
- **`home_allow_coding_agents`:** the directories these agents hardcode in
  `$HOME`, allowed for [xdg](../xdg)'s guard.
- **`bin_allow_coding_agents`:** the `aside` CLI Aside.app links into
  `~/.local/bin`, allowed for the same guard.

Claude Code's native binary needs its `postinstall`, which aube skips, so [Bun](https://bun.sh)
(from [runtimes](../runtimes)) runs it; see the comment in
[`mise.toml`](mise.toml).
