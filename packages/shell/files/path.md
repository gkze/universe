# PATH

One list, defined in [`path.zsh`](path.zsh), gives every way a process can
start the same `$PATH`, in the same order:

1. mise shims (`$XDG_DATA_HOME/mise/shims`)
2. `~/.local/bin` (mise itself, app CLIs like `zed` and `rex`, and locally
   built tools)
3. system directories from `/etc/paths` and `/etc/paths.d`
4. Homebrew's bin directory (`/opt/homebrew/bin` on macOS,
   `/home/linuxbrew/.linuxbrew/bin` on Linux — CLIs linked by mise's brew-cask
   store, such as `flashspace` and `hex`)

Interactive shells then run `mise activate`, which puts the real install
directories ahead of the shims and adds per-directory mise config. The tools
that resolve are the same; only the path to each differs.

```mermaid
flowchart TD
  subgraph launch["How the process starts"]
    c["zsh -c<br/>scripts, git hooks"]
    lc["zsh -lc<br/>IDE environment probes"]
    lic["zsh -lic<br/>terminal tabs"]
    gui["GUI apps<br/>Dock, Raycast"]
  end

  zshenv["~/.zshenv, $ZDOTDIR/.zshenv<br/>sources path.zsh"]
  zprofile_sys["/etc/zprofile<br/>path_helper reorders PATH"]
  zprofile["$ZDOTDIR/.zprofile<br/>sources path.zsh again"]
  zshrc["$ZDOTDIR/.zshrc<br/>mise activate zsh"]
  agent["launchd agent path-env<br/>zsh -lc, then launchctl setenv PATH"]
  launchd["launchd user session"]

  shims(["Same PATH<br/>tools via mise shims"])
  full(["Same PATH<br/>tools via real install paths"])

  c --> zshenv
  lc --> zshenv
  lic --> zshenv
  zshenv -->|non-login| shims
  zshenv -->|login| zprofile_sys --> zprofile
  zprofile -->|non-interactive| shims
  zprofile -->|interactive| zshrc --> full
  agent -->|at login| launchd
  gui --> launchd --> shims

  classDef repo fill:#EEEDFE,stroke:#534AB7,color:#3C3489
  classDef system fill:#F1EFE8,stroke:#5F5E5A,color:#444441
  classDef result fill:#E1F5EE,stroke:#0F6E56,color:#085041
  class zshenv,zprofile,zshrc,agent repo
  class zprofile_sys,launchd system
  class shims,full result
```

Purple nodes are managed by this repository; gray nodes belong to macOS.

## Where each piece lives

| File                                                | Package          | Role                                                                                  |
| --------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------- |
| `~/.config/zsh/path.zsh`                            | [shell](..)      | The list. Idempotent: it rebuilds PATH into the same order however often it runs.     |
| `~/.zshenv`, also linked as `~/.config/zsh/.zshenv` | [xdg](../../xdg) | Sources `path.zsh` in every zsh. A zsh that inherits `ZDOTDIR` reads the second link. |
| `~/.config/zsh/.zprofile`                           | [shell](..)      | Sources `path.zsh` again after `path_helper` in login shells.                         |
| `~/.config/zsh/.zshrc`                              | [shell](..)      | Interactive only: `mise activate zsh`, then Rex's own CLI first.                      |
| `dev.mise.path-env` LaunchAgent                     | [shell](..)      | Exports a login shell's PATH to launchd for GUI apps.                                 |

## Not covered

- `bash` and `sh` aren't configured. Nothing here uses them interactively, and
  macOS `path_helper` gives bash login shells the system directories.
- A GUI app picks up launchd's PATH when it starts. After you change
  `path.zsh`, re-run the agent (or log out and back in), then restart the app:
  `launchctl kickstart "gui/$(id -u)/dev.mise.path-env"`.
