# shell

zsh: its startup files, the one `PATH` list, plugins, history, frecency
`cd`, fuzzy finding, the zsh completions every package declares, and the
man pages of mise's tools.

## What it provides

- **Startup files** in `$ZDOTDIR` (`~/.config/zsh`):
  [`zprofile`](files/zprofile), [`zshrc`](files/zshrc) and
  [`path.zsh`](files/path.zsh), the single list `PATH` is built from
  ([`files/path.md`](files/path.md) explains it).
- **Vim mode** from zsh's own widgets: text objects, surround, `v` to edit
  the line in `$EDITOR`, a bar or block cursor per mode, and the Emacs
  editing keys kept in insert mode. There, `Ctrl-W` deletes one path
  component (or the value after `--flag=`) and `Alt-Backspace` the whole
  path, back to the last space.
- **Tools:** [Sheldon](https://sheldon.cli.rs) for plugins
  ([`plugins.toml`](files/sheldon/plugins.toml)), [Atuin](https://atuin.sh) for
  history (local only, [`config.toml`](files/atuin/config.toml)),
  [zoxide](https://github.com/ajeetdsouza/zoxide) and
  [fzf](https://github.com/junegunn/fzf), with Atuin, fzf and
  `fast-syntax-highlighting` [Catppuccin](https://catppuccin.com) colors per
  flavor (see [appearance](../appearance)). `.zshrc` also points
  `EZA_CONFIG_DIR`, `PGCLIRC` and `OPENCODE_CLI_CONFIG_CONTENT` at the active
  flavor when those files exist, and caches `LS_COLORS` per flavor via
  [vivid](https://github.com/sharkdp/vivid).
- **Completions:** each package lists its commands' zsh completions in a
  `completions.toml` beside its `mise.toml` (the format is in this package's
  [`completions.toml`](completions.toml)).
  [`src/ZshCompletions.ts`](src/ZshCompletions.ts) writes them all
  into one `fpath` directory at bootstrap, and `.zshrc` reruns it in the
  background when they go stale. A command that prints its completion runs
  again only when the file it resolves to (its version) or its declaration
  changes, since running one can have effects (ykman's opens the smartcard
  reader and flashes a YubiKey). Prefer native completions. Use `[bindings]`
  to share a function between command names or opt into Zsh's
  `_gnu_generic` for tools with parseable `--help` output. It completes
  options and paths without knowing the command's subcommands.
- **Man pages:** [`src/ManPages.ts`](src/ManPages.ts) gives every
  command the tools mise installs for the device (those it selects in
  `$HOME`) a page in `$XDG_CACHE_HOME/man`, which
  [`20-shell.conf`](files/environment.d/20-shell.conf) puts first on
  `MANPATH`. macOS's `man` would otherwise find only the pages beside `PATH`
  directories named `bin`, and show the system's older pages for the
  [conda-forge](https://conda-forge.org) tools. A command gets, in order: the page its tool ships (in a
  man tree or loose), one another tool supplies (eza's man archive), the
  page of another name for the same file (`awk`), one
  [help2man](https://www.gnu.org/software/help2man/) writes from its
  `--help` (cached in `$XDG_CACHE_HOME/man-generated`, once per version,
  failures included: delete a `.failed` file to retry), or its parent
  command's. Pages count only when named after a command, so
  a conda environment's dependencies don't shadow the system's pages. A run
  fails, naming them, if any command is left without one. It runs at
  bootstrap and, like the completions, again in the background when a
  `mise.lock` changes. On macOS, [`zshenv`](../xdg/files/zshenv) skips
  `path_helper` so the system's pages stay behind mise's. The rules are in
  [`ManPageRules.ts`](src/ManPageRules.ts) and
  [`ManPageCoverage.ts`](src/ManPageCoverage.ts).
- **mise's own page:** mise isn't one of its tools, so
  [`src/MiseManPage.ts`](src/MiseManPage.ts), run by the same
  script, renders it from `mise usage` with
  [usage](https://usage.jdx.dev), as mise's repository does, into
  `share/man/man1/mise.1` beside the `bin` directory mise is in
  (`~/.local/share/man`), where `man` finds it unaided. mise's binary is
  among the script's inputs, so `mise self-update` brings a new page.
- **The `path-env` LaunchAgent:** at login, a login zsh builds `PATH` exactly
  as terminals do and hands it to launchd, so GUI apps get it too.

mise's own zsh activation is off: `path.zsh` and `.zshrc` activate it, and
`~/.zprofile` and `~/.zshrc` stay absent ([xdg](../xdg) sets `ZDOTDIR`).
