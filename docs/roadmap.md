# Roadmap

What's planned and what's waiting on a decision. Move items out as they land.

## Loose ends

Small items left by finished work. Each needs a short step, a check or a
human, not design.

- **XDG strays:** `mise bootstrap`'s check lists entries in `$HOME` no
  `home_allow_*` var covers. Already redirected, left from before launchd
  had the variable (move the data, then delete): `.grok`, `.fx`, `.pi`.
  Redirectable but not yet: `.codex` (`CODEX_HOME`), `.npm`
  (`NPM_CONFIG_CACHE`). Delete: `.zshrc` (Devin's installer appended a PATH
  line), `.zcompdump`, `.idlerc` (empty). Check whether they can move, else
  allow with the reason: `.grokbot`, `.capy`, `.t3`, `.devin-shared` (`.aside`,
  `.cursor`, and `.devin` are already allowlisted in
  `packages/coding-agents/mise.toml`).
- **`~/.local/bin` strays:** the same check lists commands nothing declares.
  For each, declare it as a mise tool, allow it in a `bin_allow_<name>` var
  with the reason, or delete it: `ardia`, `t3`, `up` (links their apps or
  installers made), `browse`, `agy_acp_server.par`.
- **Tailscale:** confirm the cask install and allow its network extension,
  then verify.
- **Secrets roots (human):** print the 1Password Emergency Kit without the
  account password, store it with the sealed passphrase copy, and delete the
  PDF copies from Downloads and synced folders. Enable MFA on Infisical
  (prefer a security key if it's supported) and put its recovery codes on
  paper too. Run `infisical login`, then confirm `infisical vault` reports
  `auto`.

## In progress

- **macOS apps without Homebrew:** packages/mise-sparkle installs and updates
  apps from their Sparkle appcasts (Town, 1git, Clearly, Nimbus so far). Next:
  move Rex onto it,
  publish it for other mise users as a signed packslip release from this
  repository (`packslip:gkze/universe/packages/mise-sparkle`, once CI exists),
  verify signed appcasts too, and find a path for apps without appcasts.
- **System cleanup** of caches and reconstructible data; agent sessions are
  off limits.

## Open decisions

- **Zed and Zoom plugins on a fresh machine:** the first run links each
  plugin by hand, because `[bootstrap.plugins]` doesn't resolve relative paths
  the way `[plugins]` does (see [gotchas.md](gotchas.md)). Options: ask mise
  upstream to resolve them the same way (a small change; the link step then
  goes), or a `git::…//packages/mise-zed` URL (installs from the remote, forge
  path in a package).
- **Prove a fresh bootstrap:** run the README's first run in a clean macOS
  virtual machine (Tart) to catch what reading the code misses.
- **Upstream the card-tool fixes:** open pull requests on Codeberg for
  `openpgp-card-ssh-agent` and `oct-git`, then return to crates.io releases.

## Parked

- Move the public certificate out of iCloud Drive.
- Older GitHub GPG and SSH keys: keep while the older OpenPGP key stays active.
- A dotfile tree without hidden files in the repo, via `dot_prefix` and
  `[dotfile_groups]`.
- A repository-wide "no comments" rule.
- Keyboard shortcuts for Shortcuts actions: a mise-installed hotkey tool that
  runs `shortcuts run`, configured through `[dotfiles]`.
- A policy for software that writes plaintext credentials to disk.

## Tooling gaps

Where the tooling falls short of the philosophy, found while reshaping the
repository around users as apps.

- **Person-neutral packages aren't enforced.** Add a Bun check that fails when
  identifiers from an `apps/user-*` app (names, key fingerprints, forge org
  paths) appear under `packages/`.
- **Two hk steps still see only `packages/`:** `rex-config-check` and
  `lua-test`. Widen them to `apps/*` when a user app carries Rex config or Lua.
- **The repo's Zed language servers depend on a user's settings.** Zed installs
  extensions only from user settings, so `.zed/settings.json`'s servers work
  only for a user whose settings list them. Ship a shared fragment every user
  app includes, or document the step.
- **Generic packages build from one person's forks:** `packages/openpgp-card`
  builds `oct-git` and the SSH agent from `gkze/` forks until the upstream fix
  lands (see the open decision above), and `packages/rex` depends on the
  `gkze/rex-sdk` fork.
- **No publishing path.** No CI, no remote, and no release or versioning tooling
  for npm, crates.io, LuaRocks or app distribution.
- **No license tooling.** REUSE (`reuse lint`) can check that every file
  declares the MIT license.
- **An installed language without project tooling.** Python is installed but
  has no formatter, linter, type checker, tests or language server configured
  (ruff and ty). Add them with the first Python project. Rust got its tooling
  with packages/oxlint-effect.
- **No cross-language build graph.** Bun workspaces cover TypeScript and a
  Cargo workspace covers Rust; nothing tracks changes across languages. See
  [research.md](research.md).
- **Font fingerprints are recorded but never checked** (covered by the Bun
  automation item below).

## Next

- **Secure Enclave signing, the rest of the way.** The `user-gkze` Secure
  Enclave subkeys are already bound (2026-12-02) and `oct-git` falls back to a
  local build at `$XDG_DATA_HOME/sq-secure-enclave/bin/sq`. What remains:
  import `sequoia-keystore` v0.7.2 into `packages/sequoia-keystore` with its
  history (Josh; needs universe's first commit and a clean index), commit the
  `secure-enclave` backend on top, install the patched `sq` and
  `sq-secure-enclave` through mise, and offer the backend upstream. The
  `oct-git` and SSH agent forks can come in the same way.
- **A generic identity runbook.** The OpenPGP ceremony and operations
  runbooks in `apps/user-gkze/identity` are mostly procedure; move the
  procedure into `packages/openpgp-card` and keep only the key holder's
  facts (fingerprints, card serial, storage) in the user app.
- **A user-app template:** a minimal `apps/user-<name>` skeleton.
- **Bun TypeScript automation, designed around Effect.** Bun workspaces at the
  root are in place (first package: the Rex client, since replaced by rex-sdk).
  Move shell logic into TypeScript:
  - the private-email hook and per-file checks
  - the font fingerprint check, and the font quarantine and `fontd` steps
  - update tasks for pinned things: Sheldon plugins, Rex, Capy, T3 Code
    Nightly, OpenCode Dev, fork commits, the catppuccin/starship commit
- Neovim beyond rocks.nvim, Catppuccin, Tree-sitter, and the project's
  language servers, formatters and linters (packages/neovim, `.nvim.lua`)
  and the explorer and outline sidebars: completion and mini.nvim modules.
- **Install packages/zed-efm without the command palette.** Zed installs a
  dev extension only through **zed: install dev extension**, so a fresh
  machine needs that step by hand. Automate it if Zed gains a CLI or settings
  entry for local extensions, or publish the extension.
- **Upstream the text object queries:** each file in
  `packages/neovim/files/nvim/queries` is a candidate pull request to
  nvim-treesitter-textobjects (Pkl, EditorConfig, gitcommit, diff,
  `.gitignore` and JSONC are new; the zsh numbers fix a bug). Delete each
  local file once upstream has it; the coverage test shows whether it does.
- **Infisical Agent Vault pilot:** proxy one API token so coding agents hold
  only a placeholder. First confirm it runs on Infisical Cloud and on the
  trial plan. Run the vault where agents can't read its credentials or the
  CLI login (another macOS user, or a VM or container), and trust its CA only
  in the proxied processes (`NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`), never
  system-wide.
- A Starship preset, with a Nerd Font symbols fallback.
- Rex updates from its Sparkle appcast instead of a hand pin (through
  packages/mise-sparkle).

## Later

- OS hardening, lockdown settings and an auto-update policy (including
  automatic `mise upgrade`).
- Linux devices, composed from the cross-platform feature packages
  (`catppuccin`, `cli-tools`, `coding-agents`, `git`, `gnu-userland`, `neovim`,
  `openpgp-card`, `runtimes`, `secrets`, `shell`, `skills`, `ssh`, `starship`,
  `unix-userland`, `xdg`). Check first
  that mise skips `bootstrap.macos` and `bootstrap.settings.macos` on Linux.
- Upstream contributions: package-manager types for mise's plugin template, and
  a `mise plugins types` command.
- Port existing personal repositories in as the repository matures.
- Research directions, kept ready in [research.md](research.md).
