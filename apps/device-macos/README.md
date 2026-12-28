# Generic macOS development profile

This device profile sets up an Apple silicon Mac for terminal work.
[The package links](mise-config/conf.d) select the shared shell, Git,
Neovim, command-line tools, language runtimes and coding agents.
[The settings](mise-config/config.toml) keep Rust under the home directory
and disable the graphical Git client. No personal account, signing key,
machine name or dedicated build volume is required.

## Install

Start with Xcode Command Line Tools, mise on PATH and a checkout of
Universe. Use a terminal in the signed-in macOS session so Cursor can set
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

Open a new login shell. Install Python and Rust first so gcloud can
find the Python installation and Cargo has a toolchain for source builds.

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
page generation, install the checkout's Bun dependencies as described in
[the repository setup](../../README.md). A minimal deployment can instead
bundle [the shell entry point](../../packages/shell/src/Bin.ts) with
`bun build --target=bun` on a prepared checkout and put the bundle at
the same relative path in the deployment copy.

Git requires an explicit identity before committing. Sign in to individual
tools only when needed. Refresh this profile's lock from the home directory
with `mise lock --global --platform macos-arm64` and review the generated
changes together with the dependency locks.
