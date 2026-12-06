# Orphan audit

Find files with no live consumer: residue of uninstalled apps, dead background
services (`launchd` on macOS, `systemd` on Linux), expired temp files, stale
backups, and dev-build leftovers. Rank by **evidence strength**, not size; a
4 KiB dead agent/unit beats a 2 GiB live cache.

## Scope and definition

Default to `$HOME` (`~/Library` plus XDG roots on macOS; `~/.config`,
`~/.local/share`, `~/.local/state`, `~/.cache`, and home dotdirs on Linux) and
exclude cloud-synced mounts (`~/Library/CloudStorage` or FUSE mounts). A file
is junk only when **all three** fail:

1. **Live consumer** — an installed app or package, `launchd`/`systemd`, an
   open handle, `PATH`, shell rc, or login item reads it.
2. **Future consumer** — keys, tuned configs, session history, or licenses the
   user would plausibly want back.
3. **Salvage value** — losing it costs real, non-automatic work.

## Method

1. **Build the installed-owner index first.**

   **macOS** (join on **bundle identifier**, never display name):

   ```sh
   for a in /Applications/*.app ~/Applications/*.app \
     /System/Applications/*.app; do
     [ -d "$a" ] || continue
     printf '%s\t' "$a"
     plutil -extract CFBundleIdentifier raw \
       "$a/Contents/Info.plist" 2>/dev/null || echo '-'
   done
   mise ls --json 2>/dev/null
   ps -axo comm= | sort -u
   ```

   **Linux** (packages, desktop entries, Flatpak/AppImage/Snap, Mise, processes):

   ```sh
   mise ls --json 2>/dev/null
   command -v dpkg-query >/dev/null && dpkg-query -W -f='${Package}\n'
   command -v pacman >/dev/null && pacman -Qq
   command -v rpm >/dev/null && rpm -qa --qf '%{NAME}\n'
   command -v flatpak >/dev/null && flatpak list --app --columns=application
   ls /usr/share/applications ~/.local/share/applications 2>/dev/null
   ps -eo comm= | sort -u
   ```

   Also inspect declared XDG allowlists (`home_allow_*` / `bin_allow_*` mise
   vars, if present) and `PATH` before calling CLI dotdirs orphaned; CLI state
   is owned by binaries, not GUI bundles.

2. **Run positive consumer checks per candidate.** Record which checks ran:
   - **macOS LaunchAgents/Daemons:** inspect `ProgramArguments` via
     `plutil -extract ProgramArguments xml1 -o - "$f"` and check `test -e` on
     each target executable.
   - **Linux `systemd` user units:** inspect `~/.config/systemd/user/*.service`
     `ExecStart=` targets and check `systemctl --user list-unit-files` plus
     `test -e` on each binary.
   - **Open handles:** `lsof +D <path>` (or `fuser` on Linux) on narrowed
     targets.
   - **Running owners:** `pgrep -fl <name>`.
   - **Config references:** `rg -F <path>` across `~/.config` and shell startup
     files.

   "Not seen referenced" is not evidence; "absent from installed-owner index,
   `mise`, `PATH`, service manager, and open handles" is.

3. **Scan depth-limited categories:**
   - **macOS app residue:** `~/Library/` (`Application Support`, `Caches`,
     `Preferences`, `Containers`, `Group Containers`, `WebKit`, `Logs`,
     `HTTPStorages`) whose bundle ID has no live owner.
   - **Linux app residue:** `~/.config`, `~/.local/share`, `~/.local/state`,
     `~/.cache`, and `~/.var/app` (Flatpak) entries whose owning package or
     binary is absent.
   - **Dead services:** LaunchAgents/Daemons (macOS) or `systemd` user units
     (Linux) pointing at missing executables.
   - **Backup droppings:** `*~`, `*.bak`, `*.orig`, `*.rej`, `*.swp`, dated
     migration backups — only when a newer live counterpart exists.
   - **Expired ephemera:** `*.ips`/`*.crash` or core dumps older than ~30 days,
     Squirrel `*.ShipIt` caches, stale `*.download`/`*.tmp` partials, and
     holderless lock/pid files.
   - **Dev-build residue:** `*.dev`, `*.beta`, nightly profiles whose build no
     longer exists.
   - **Orphaned CLI dotdirs:** split config from data before proposing.

4. **Apply the five-test veto cascade (any failure vetoes):**
   - **Consumer:** unreferenced by every live index?
   - **Role:** protocol-temp or regenerable (durable user state vetoes)?
   - **Provenance:** creator verifiably absent from all install sources?
   - **Freshness:** stale for its role (~30 days for crash reports; superseded
     for config backups)?
   - **Loss:** deleting costs nothing or regenerates automatically (re-login or
     unrecoverable data vetoes)?

5. **Tier proposals by evidence strength:**
   - **High:** dead protocol-temp with verified no-holder, or owner proven
     absent everywhere. Propose with full evidence.
   - **Medium:** re-fetchable caches, stale diagnostics, derived artifacts.
     Propose as a category batch.
   - **Low:** name-similarity duplicates or `.bak` files whose live counterpart
     may be broken. Report only; never propose by default.

   Report per item: path, category, tier, size (secondary), evidence lines, and
   disposition (quarantine versus direct removal of regenerable ephemera).

## Safety gates and cleanup (after explicit approval)

- **Quarantine before delete.** Default disposition is moving approved items to
  `~/.local/share/orphan-quarantine/<YYYY-MM-DD>/` with a manifest line per
  file (origin path, category, tier, evidence, timestamp). Purge quarantine
  only after at least a 7-day soak and a second explicit approval. Reserve
  direct removal/Trash for High-tier regenerable ephemera.
- **Category-scoped approval.** Ask per category ("quarantine 67 `.ips` files"),
  not per individual file.
- **Hardlinks:** check link count before acting (`/usr/bin/stat -f %l` on
  macOS; `stat -c %h` on Linux); unlinking one hardlink frees no space and can
  break a sibling consumer.
- After moving, re-run the category scans and report before/after counts plus
  the quarantine path and planned purge date.
