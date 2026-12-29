# Roadmap

Track engineering work here. Remove items as they land and record the
rationale in [Decisions](decisions.md). Machine cleanup belongs with the
[device](../apps/device-zeus/README.md#maintenance) and account tasks with
the [user](../apps/user-gkze/README.md#account-maintenance).

<!-- TOC -->

- [In progress](#in-progress)
- [Open decisions](#open-decisions)
- [Parked](#parked)
- [Tooling gaps](#tooling-gaps)
- [Next](#next)
- [Later](#later)

<!-- /TOC -->

## In progress

- **Make [Isomer](../packages/isomer) build Universe.** Follow the
  [target ladder and measurements](isomer.md) from generating its own
  bindings through reproducible applications and device convergence.
  Try the [self-build](../packages/isomer/README.md#measure-binding-reuse)
  or inspect the [proposed app graph](../packages/isomer/README.md#plan-a-computation)
  without compiling the app.

- **Install macOS apps without [Homebrew](https://brew.sh).** Publish
  [mise-sparkle](../packages/mise-sparkle) as a signed packslip release
  (`packslip:gkze/universe/packages/mise-sparkle`). Verify signed
  [Sparkle](https://sparkle-project.org) appcasts and decide how to handle
  apps that have no feed.

## Open decisions

- **Choose an embedding model for [Autobrain](../packages/autobrain).** A local
  model keeps conversations on the machine. One candidate is
  [Qwen3-Embedding-0.6B](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF),
  a 639 MB download that [Antfly](https://github.com/antflydb/antfly)
  runs locally. A hosted model would receive every conversation.
- **Local plugins on a fresh Mac.** [First run](../README.md#first-run)
  links the plugins manually because [mise](https://mise.jdx.dev) handles
  [relative paths](gotchas.md#local-plugins-fail-to-load) differently during
  bootstrap. Ask upstream for consistent path resolution or decide whether
  installing from a remote repository is worth losing local edits.

## Parked

- A dotfile tree without hidden files in the repo, via `dot_prefix` and
  `[dotfile_groups]`.
- A repository-wide "no comments" rule.
- Keyboard shortcuts for Shortcuts actions: a mise-installed hotkey tool that
  runs `shortcuts run`, configured through `[dotfiles]`.
- A policy for software that writes plaintext credentials to disk.

## Tooling gaps

Where the tooling falls short of the philosophy, found while reshaping the
repository around users as apps.

- **Person-neutral packages.** [Repository policy](../packages/repository-policy)
  catches deployment paths, explicit signing fingerprints, local profile
  addresses and personal forge selectors. Review personal preferences and
  ambiguous names when adding new configuration.
- **Share [Zed](https://zed.dev) extension settings.** Language servers in
  [the project settings](../.zed/settings.json) depend on extensions that
  users install through personal settings. Ship a shared fragment for user
  apps or document the installation step.
- **Retire personal fork pins** in [user configuration](../apps/user-gkze/mise.toml)
  and [workspace overrides](../package.json) as upstream fixes land.
- **Publishing.** [Meerkat has a release workflow](../.github/workflows/meerkat.yml).
  Decide which other units, if any, should ship independently.
- **No license tooling.** [REUSE](https://reuse.software) (`reuse lint`) can check that every file
  declares the MIT license.
- **An installed language without project tooling.** Python is installed but
  has no formatter, linter, type checker, tests or language server configured
  ([ruff](https://docs.astral.sh/ruff/) and [ty](https://docs.astral.sh/ty/)).
  Add them with the first Python project. Rust got its tooling with
  [`packages/oxlint-effect`](../packages/oxlint-effect).

## Next

- **Prove a fresh bootstrap:** run the [README](../README.md#first-run)'s first run in a clean macOS
  virtual machine ([Tart](https://tart.run)) to catch what reading the code misses.
- **Upstream the card-tool fixes:** open pull requests on Codeberg for
  [`openpgp-card-ssh-agent`](https://codeberg.org/openpgp-card/ssh-agent) and
  [`oct-git`](https://codeberg.org/openpgp-card/oct-git), then return to [crates.io](https://crates.io) releases.
- **Upstream the Secure Enclave backend and bring in card-tool forks via
  [Josh](https://github.com/josh-project/josh).** [`packages/sequoia-keystore`](../packages/sequoia-keystore)
  is imported at v0.7.2 with the `secure-enclave` backend committed on top,
  and mise builds both the patched `sq` ([`packages/openpgp-card`](../packages/openpgp-card))
  and `sq-secure-enclave` ([`packages/sequoia-secure-enclave`](../packages/sequoia-secure-enclave))
  into `~/.local/bin`. What remains: offer the `secure-enclave` backend
  upstream (`josh-filter ':/packages/sequoia-keystore'`), and bring the
  `oct-git` and SSH agent forks in the same way if needed.
- **A generic identity runbook.** The OpenPGP ceremony and operations
  runbooks in [`apps/user-gkze/identity`](../apps/user-gkze/identity) are mostly procedure; move the
  procedure into [`packages/openpgp-card`](../packages/openpgp-card) and keep only the key holder's
  facts (fingerprints, card serial, storage) in the user app.
- **A user-app template:** a minimal `apps/user-<name>` skeleton.
- **Move remaining shell logic into [Bun](https://bun.sh) TypeScript with
  [Effect](https://effect.website).** Cover these tasks first.
  - remaining multi-line checks in [hk](../.config/hk.pkl)
  - font fingerprint verification, quarantine handling and `fontd` steps
  - updates for pinned releases and commits, including
    [Sheldon](https://sheldon.cli.rs) plugins, Capy,
    [T3 Code Nightly](https://github.com/pingdotgg/t3code), OpenCodex,
    Magpie, personal forks and [`catppuccin/starship`](https://github.com/catppuccin/starship)
- [Neovim](https://neovim.io) beyond [rocks.nvim](https://github.com/nvim-neorocks/rocks.nvim),
  [Catppuccin](https://catppuccin.com), [Tree-sitter](https://tree-sitter.github.io/tree-sitter/), and the project's
  language servers, formatters and linters ([`packages/neovim`](../packages/neovim), [`.nvim.lua`](../.nvim.lua))
  and the explorer and outline sidebars: completion and [mini.nvim](https://github.com/echasnovski/mini.nvim) modules.
- **Install [`packages/zed-efm`](../packages/zed-efm) and
  [`packages/zed-blood`](../packages/zed-blood) without the command palette.** Zed installs a
  dev extension only through **zed: install dev extension**, so a fresh
  machine needs that step by hand. Automate it if Zed gains a CLI or settings
  entry for local extensions, or publish the extensions.
- **Upstream the text object queries:** each file in
  [`packages/neovim/files/nvim/queries`](../packages/neovim/files/nvim/queries) is a candidate pull request to
  [nvim-treesitter-textobjects](https://github.com/nvim-treesitter/nvim-treesitter-textobjects) (Pkl, EditorConfig, gitcommit, diff,
  `.gitignore` and JSONC are new; the zsh numbers fix a bug). Delete each
  local file once upstream has it; the coverage test shows whether it does.
- **[Infisical](https://infisical.com) Agent Vault pilot:** proxy one API token so coding agents hold
  only a placeholder. First confirm it runs on Infisical Cloud and on the
  trial plan. Run the vault where agents can't read its credentials or the
  CLI login (another macOS user, or a VM or container), and trust its CA only
  in the proxied processes (`NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`), never
  system-wide.
- A [Starship](https://starship.rs) preset, with a Nerd Font symbols fallback.

## Later

- OS hardening, lockdown settings and an auto-update policy (including
  automatic `mise upgrade`).
- Compose a Linux device from portable [packages](../packages). First verify
  that mise skips `bootstrap.macos` and `bootstrap.settings.macos` on Linux.
- Upstream contributions: package-manager types for mise's plugin template, and
  a `mise plugins types` command.
- Port existing personal repositories in as the repository matures.
- Research directions, kept ready in [research.md](research.md).
