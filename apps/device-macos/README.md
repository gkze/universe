# Generic macOS development profile

This device profile sets up an Apple silicon Mac for terminal work.
[The package links](mise-config/conf.d) select the shared shell,
[Git](https://git-scm.com/), [Neovim](https://neovim.io/), command-line
tools, language runtimes, coding agents and shared light/dark themes
([appearance](../../packages/appearance)).
[The settings](mise-config/config.toml) keep [Rust](https://www.rust-lang.org/)
under the home directory
and disable the graphical Git client. No personal account, signing key,
machine name or dedicated build volume is required.

## Migrate an existing account

Keep the deployment separate from working checkouts. Back up the existing
configuration, repositories (including indexes, stashes and untracked files)
and local application state. Test a restore on another disk before retiring
the old toolchain. Keep a second way to log in throughout the change.

Preview from the home directory with `MISE_CONFIG_DIR` set to the absolute
path of [this profile](mise-config). Run `mise dot diff` and
`mise install --locked --dry-run`. Check the [agent homes](../../packages/coding-agents/files/environment.d/20-coding-agents.conf)
and [runtime homes](../../packages/runtimes/files/environment.d/20-runtimes.conf)
separately. Changing an environment variable can hide existing sessions even
when every dotfile destination is empty. Pause writers, migrate to empty
destinations and verify the histories before switching. Reconcile any
divergent copies before restarting clients.

After installation, check the targets of existing shims if a command reports
an unsupported lockfile version. An older [mise](https://mise.jdx.dev)
executable may still own them. Preserve unrelated commands before running
`mise reshim --force`. Verify a fresh login, remote access and the environment
of restarted services before removing their old dependencies.

## Install

Start with [Xcode Command Line Tools](https://developer.apple.com/xcode/resources/),
mise on PATH and a checkout of Universe. Use a terminal in the signed-in
macOS session so [Cursor](https://cursor.com/) can set
its update channel. Keep the checkout in place. The links depend on it.

For a fresh account, run these commands from the checkout root. If
`~/.config/mise` already exists, review and back it up first. Review
conflicts with existing shell files before applying the dotfiles.

```sh
mkdir -p ~/.config
ln -s "$PWD/apps/device-macos/mise-config" ~/.config/mise
cd ~
mise bootstrap --only repos --yes
mise dot diff
mise dot apply
```

Open a new login shell. Install [Python](https://www.python.org/) and Rust
first so [gcloud](https://cloud.google.com/sdk/gcloud) can find Python
and [Cargo](https://doc.rust-lang.org/cargo/) has a toolchain for source builds.

```sh
mise install --locked python rust mr-boxington
mise install --locked
sheldon lock
mise ls --missing
mise dot diff
```

Use the selective bootstrap above. An unrestricted `mise bootstrap`
also requests desktop applications declared by the shared
[coding agents package](../../packages/coding-agents). Leave those
packages unapplied when `mise doctor` reports them.

Neovim syncs its plugins on first launch. For shell completion and manual
page generation, install the checkout's [Bun](https://bun.sh) dependencies as described in
[the repository setup](../../README.md). A minimal deployment can instead
bundle [the shell entry point](../../packages/shell/src/Bin.ts) with
`bun build --target=bun` on a prepared checkout and put the bundle at
the same relative path in the deployment copy.

Git requires an explicit identity before committing. Sign in to individual
tools only when needed. Refresh this profile's lock from the home directory
with `mise lock --global --platform macos-arm64` and review the generated
changes together with the dependency locks.
