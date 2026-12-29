---
description: >
  Audit system disk space (`volume`), orphaned files and uninstalled-app
  residue (`orphans`), runaway CPU/memory/swap load (`load`), and macOS TCC
  privacy permissions or cross-app `EPERM` failures (`tcc`). Use when the user
  asks to reclaim disk space, find orphaned app or service residue, shed CPU or
  RAM load, audit macOS privacy lists, or debug cross-app `EPERM` denials.
  Cross-platform (`macos`, `linux`; `tcc` is macOS-only). Read-only by default;
  proposes first and mutates only after explicit approval.
name: audit-system
---

# Audit system

Audit and reclaim local storage, file hygiene, live resource load, or (on
macOS) TCC privacy permissions. Read-only by default: one measurement pass, one
ranked proposal, and one explicit authorization boundary before any deletion,
quarantine move, process signal, or privacy-pane removal.

## Mode routing

Select the mode from the user's argument (`volume`, `orphans`, `load`, or
`tcc`) or from the symptom they describe, detect the OS (`uname -s`), and load
**only** the matching reference file:

| Argument  | Reference               | Scope                                                                                                 |
| --------- | ----------------------- | ----------------------------------------------------------------------------------------------------- |
| `volume`  | `references/volume.md`  | Disk capacity and `dust`-based usage ranked by safe reclaimable space (macOS + Linux)                 |
| `orphans` | `references/orphans.md` | Evidence-ranked uninstalled-app/service residue, dead agents/units, and stale backups (macOS + Linux) |
| `load`    | `references/load.md`    | Subtree CPU, RSS, and swap diagnostics with safe root-first load shedding (macOS + Linux)             |
| `tcc`     | `references/tcc.md`     | macOS-only TCC privacy-list audit and System Settings removal via `tcctool`, plus `EPERM` debugging   |

If the user passes no argument and the request is broad (for example "audit my
machine"), inspect the cheapest read-only signals across modes or ask which
mode they want before running privileged scans. Never mutate across modes
without separate explicit approval per category or tier.

## Shared safety invariants

These rules govern every mode and are never relaxed by a generic "clean it up":

- **Propose first, mutate only what is approved.** Quote the approved items or
  categories back in one line before executing. Delete or signal nothing
  adjacent.
- **One elevation, one approval.** Host permission review prompts once per tool
  call containing `sudo`. When a mode needs root, run the entire privileged
  phase in **one** shell call (`sudo -v && sudo sh -c '...'`) with generous
  scope so follow-up questions never trigger a second `sudo` prompt. Never run
  `sudo -n` probes or per-item `sudo` commands.
- **Protected keep-list (irreconstructible by default).** Never propose
  deleting or moving these unless the user explicitly names them:
  - Agent session, transcript, and memory stores (`$CLAUDE_CONFIG_DIR` or
    `~/.claude`, `$CODEX_HOME` or `~/.codex`, `~/.config/claude`,
    `~/.local/share/codex`, `~/.cursor`, `~/.factory`, `~/.fx`, `~/.gemini`,
    `~/.pi`, `~/.local/share/opencode`, `~/.local/share/fx`,
    `~/.local/share/muse`, `~/.local/share/nanocode`, and similar).
  - Keys, credentials, and trust stores (`~/.ssh`, `~/.gnupg*`, hardware-key
    configs, Keychain/keyring items, encrypted vault configs).
  - Browser profiles, handwritten configs (`~/.config`, dotfiles repos),
    personal files (`~/Documents`, `~/Pictures`, Photos, Messages), and live
    global CLI/tool installs (`~/.local/share/bun`, active Mise or Rustup
    toolchains).
- **Safe execution hygiene.** Prefer native reclamation commands
  (`bun pm cache rm`, `pnpm store prune`, `mise prune`, `tcctool`,
  `journalctl --vacuum-time`) over `rm -rf`. In zsh, pass path lists via arrays
  (never unquoted variables, which do not word-split and silently no-op). Never
  touch OS-protected system paths (`/System`, `/usr` outside `/usr/local`,
  `/private/var/db`, `/boot`, `/proc`, `/sys`).
- **Verify independently.** Re-read authoritative state (`df`, category counts,
  `vm_stat`/`free`/`ps`, or `tcctool audit`) after any approved change and
  report the observed delta honestly.
