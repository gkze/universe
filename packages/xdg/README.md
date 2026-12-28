# xdg

[XDG](https://specifications.freedesktop.org/basedir-spec/latest/) base directories everywhere, and a guard against clutter in `$HOME`.
OS-neutral.

## What it provides

- **`~/.zshenv`** (and the same file in `$ZDOTDIR`), which sets the XDG
  variables and `ZDOTDIR` before anything else runs.
- **`environment.d`:** session variables, one file per package in
  `~/.config/environment.d/` (systemd reads that directory natively on
  Linux). [`environment.zsh`](files/environment.zsh) loads them into shells.
- **The `xdg-env` LaunchAgent:** at login, loads `environment.d` and hands
  every variable to launchd, since GUI apps read no shell startup files.
- **The guard** ([`src/Guard.ts`](src/Guard.ts), run as
  `universe xdg guard`): every package (and device or user app) lists what
  its tools leave in `$HOME` in a `home_allow_<name>` var, and what
  something other than mise puts in
  `~/.local/bin` in a `bin_allow_<name>` var. This package's `bootstrap` task
  runs at the end of every `mise bootstrap` and warns about any dotfile in
  `$HOME`, and any command in `~/.local/bin`, that no list allows and no
  `[dotfiles]` entry deploys. It never deletes.

A tool that can't be moved out of `$HOME` by an env var or setting is allowed
there, with the reason beside its entry, rather than wrapped or patched.
