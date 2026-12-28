# Philosophy

What universe is, and the reasoning behind its standing rules. The rules
themselves are canonical in [AGENTS.md](../AGENTS.md); this page records why
each one exists.

## What universe is

A universal polyglot monorepo, meant to be the last repository its users ever
need. It holds everything: the machines they work on, and every piece of
software they write, in any language, for any ecosystem. Libraries, CLIs,
desktop apps, services, web apps and research all live side by side, built and
checked to one standard.

Device configuration is where it starts. Each device is an app
(`apps/device-<name>`) that composes reusable packages (`packages/`) into a
complete, reproducible setup with a strong security baseline. The first
device, [Zeus](../apps/device-zeus), is a macOS laptop under MDM; the repository works alongside the
MDM rather than duplicating it. Configuration is declarative and applied by
[mise](https://mise.jdx.dev) and `mise bootstrap`, and Linux devices are a future target.

Existing projects are ported in as the repository matures.

## Open by design

universe is open source. Anyone can use it in whatever way suits them:

- **Consume** what it publishes, to any ecosystem's registry.
- **Fork** it, modify it and redistribute it.
- **Recombine** its packages into their own setups and projects.
- **Join** it as a user in-tree, with their own devices and configuration.

That only works if nothing in the shared parts is about one person. Each
user's specifics (identity, git profiles, preferences) live in their own user
app, `apps/user-<name>`, and devices name the user they belong to. Private data
never enters the repository at all.

## Goals

- **Longevity.** It outlives any single tool. Any component, mise included,
  can be replaced without starting over.
- **One quality bar.** Every project, in every language, gets the same
  formatters, linters, type checks, tests and supply-chain guards.
- **Atomic changes.** One commit can span a device, a library and the apps
  that use it.
- **Shared building blocks.** Projects reuse each other's packages instead of
  re-creating them.
- **Publish anywhere.** Any project can be released to its ecosystem
  ([npm](https://docs.npmjs.com), [crates.io](https://crates.io),
  [LuaRocks](https://luarocks.org), app distribution and so on) straight from
  here.
- **One command brings up a device.** Given injected credentials, a fresh
  machine reaches its declared state with a single `mise bootstrap`; every
  manual step is a gap to close.
- **High, reasonable security.** A hardware-backed OpenPGP identity, verified
  downloads, pinned and attested tools, and no secrets in the repository.
- **Minimal now, open to research.** The current shape deliberately stops at
  mise. Bigger ideas, such as a typed build graph with [Nix](https://nixos.org)-grade provenance,
  are kept ready in [research.md](research.md).

## Emerging principles

Patterns applied consistently across changes but not yet standing rules in
[AGENTS.md](../AGENTS.md). Promote one there when it should be enforced.

- **mise owns updates.** Tools that update themselves are told not to (an env
  var or setting), so the binary on disk always matches the lock. Where a tool
  can't be stopped, the gap is recorded in [gotchas.md](gotchas.md).
- **Generate from schemas, don't handwrite.** Prefer a machine-readable API
  description and generated bindings (the [Rex](../packages/rex) client, mise's plugin types)
  over hand-written ones. When a vendor publishes no schema, say so.
- **Talk to APIs directly.** Prefer a typed client over shelling out to a
  vendor CLI.
- **Prebuilt over built.** Install release binaries; building from source on a
  device is a last resort.
- **Real tools, not regexes.** Enforce a rule with a linter or parser that
  understands the format, not a pattern match.
- **Readable configuration.** TOML trees over long inline tables, multi-line
  commands over one-liners, structured values over encoded strings.

## The rules and their reasons

The rules themselves are stated once, in [AGENTS.md](../AGENTS.md); this
table gives only the reason for each.

| Rule                                                    | Why                                                                                                                                                                                       |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Packages are features**                               | The Common Closure Principle. A change to one feature touches one directory, and a device composes exactly the features it wants.                                                         |
| **Colocate by module, not by language**                 | Code serving one module evolves together; manifests stay at the package root rather than splitting trees by toolchain.                                                                    |
| **Packages are person-neutral**                         | Forks, recombination, and additional in-tree users require shared packages to hold nothing about one person.                                                                              |
| **mise first**                                          | One declarative substrate that pins versions, checks checksums and attestations, and applies macOS state with dry runs and status checks.                                                 |
| **Self-contained**                                      | Independence from whatever the OS ships, and the same tools on Linux later.                                                                                                               |
| **Bleeding edge, guarded**                              | Track upstream closely without taking a release in its first 24 hours.                                                                                                                    |
| **Reproducible, not manual**                            | A hand-copied file has no recorded source or update path.                                                                                                                                 |
| **Best-in-class formatter & linter for every format**   | Quality is enforced mechanically, in [hk](https://hk.jdx.dev) and every editor, not by memory.                                                                                            |
| **Maximum strictness**                                  | Every rule category and schema check on by default; exceptions require an explicit reason beside them.                                                                                    |
| **Reuse, don't reinvent**                               | Less code to own, and upstream fixes flow in.                                                                                                                                             |
| **No shell scripts unless absolutely necessary**        | Typed, testable automation in [Bun](https://bun.sh) TypeScript.                                                                                                                           |
| **TypeScript is Effect**                                | Typed errors, schema-decoded boundaries, testable service layers, and consistent CLI structure via [Effect](https://effect.website).                                                      |
| **Declarative, data-oriented, factored once**           | Tables of data and shared helpers in [Effected](https://github.com/spencerbeggs/effected) avoid duplicated imperative logic.                                                              |
| **No relative imports in TypeScript**                   | `#…` package imports name intent rather than file position and survive file moves.                                                                                                        |
| **Strict XDG**                                          | Tools that ignore [XDG](https://specifications.freedesktop.org/basedir-spec/latest/) scatter files across `$HOME` and `~/.local/bin`; allowlists force every exception to be intentional. |
| **Git identity by forge path**                          | Wrong-identity commits become impossible rather than unlikely.                                                                                                                            |
| **User-level apps**                                     | Least privilege: the user owns their apps unless the OS requires `/Applications`.                                                                                                         |
| **Never declare MDM-owned apps**                        | Two owners for one app means fights over versions and updates.                                                                                                                            |
| **Linux is a future target**                            | Keeping macOS pieces in macOS-only sections or packages lets Linux devices compose the rest cleanly.                                                                                      |
| **Never commit private emails, secrets or credentials** | Enforced by the [`repository-policy`](../packages/repository-policy) and `gitleaks` hooks; operational secrets flow through [Infisical](https://infisical.com).                           |
| **Verify downloaded apps**                              | Signature, notarization, and Team ID (or documented pin) are recorded next to each app entry.                                                                                             |
| **Agents never handle secrets**                         | Written into the [identity policy](../apps/user-gkze/identity/POLICY.md).                                                                                                                 |
| **Link named references to their sources**              | Readers can jump straight from prose to the canonical file, section, or upstream project, and [lychee](https://lychee.cli.rs) catches broken paths and dead URLs.                         |

## Parked

A repository-wide "no comments" rule was considered and deliberately held off.
