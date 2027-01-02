# git

[Git](https://git-scm.com) from [conda-forge](https://conda-forge.org) (current, not the OS copy),
[delta](https://dandavison.github.io/delta/), the [GitHub CLI](https://cli.github.com),
[Jujutsu](https://github.com/jj-vcs/jj) (`jj`), [git-twig](https://github.com/leostera/git-twig),
the [1git](https://git.1bye.dev) GUI on macOS, and the person-neutral git
config.

## What it provides

- **Tools:** git, delta, gh, [Jujutsu](https://github.com/jj-vcs/jj) (`jj`, a Git-compatible
  VCS), [git-twig](https://github.com/leostera/git-twig) (copy-on-write git
  worktrees via `git twig`), and [git-lfs](https://git-lfs.com). Git LFS is pinned (3.8.1) because
  `git lfs install` writes its install path into each repo's `filter.lfs`.
- **1git** (macOS, Apple Silicon): a native Git GUI from
  [git.1bye.dev](https://git.1bye.dev), installed into `~/Applications` as
  the `sparkle:1git` tool from its [Sparkle](https://sparkle-project.org) appcast, so
  [mise](https://mise.jdx.dev) is its updater.
  It needs [mise-sparkle](../mise-sparkle) linked beside this package. Its
  `1git` terminal launcher is opt-in, from the app's Settings > Application >
  Install.
- **`~/.config/git/config`** ([`files/git/config`](files/git/config)):
  defaults that suit anyone, with delta configured as the pager (using
  [ov](https://github.com/noborus/ov) downstream) and
  interactive diff filter (`zdiff3` merge conflicts, navigation, side-by-side
  view, and line numbers). It includes [Catppuccin](https://catppuccin.com)'s pinned
  [`catppuccin/delta`](https://github.com/catppuccin/delta)
  palettes and `~/.local/state/appearance/current/delta.gitconfig` (switched by
  [appearance](../appearance) between
  [`files/git/delta/latte`](files/git/delta/latte) and
  [`files/git/delta/frappe`](files/git/delta/frappe)), then
  `~/.config/git/user`, which a user app links with its identity, signing and
  per-forge profiles.
- **Zsh completions** in [`completions.toml`](completions.toml).

Identity is chosen by forge path (`~/Development/github.com/<org>/`) in the
user app's file; there is no fallback identity.
