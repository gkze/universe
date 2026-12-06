# Volume audit

Deep disk and volume space analysis with `dust`, ranked by safe reclaimable
leverage across macOS and Linux.

## Scope

Determine scope from the request: one path, `$HOME`, the primary data volume,
or every mounted writable filesystem. State the chosen scope up front and
exclude cloud-synced mounts (such as `~/Library/CloudStorage` on macOS or
FUSE/rclone mounts on Linux) with `-X` so scans do not hang on unmounted
providers.

## Method

1. **Read authoritative capacity first.**

   **macOS** (invoke `/bin/df` when GNU coreutils shadows `df` on `PATH`):

   ```sh
   /bin/df -h / /System/Volumes/Data /System/Volumes/VM
   diskutil info /System/Volumes/Data | grep -iE 'free space|purgeable'
   tmutil listlocalsnapshots /
   ```

   **Linux:**

   ```sh
   df -hT -x tmpfs -x devtmpfs -x squashfs
   lsblk -o NAME,SIZE,FSTYPE,FSAVAIL,FSUSE%,MOUNTPOINT
   ```

   Report container/filesystem capacity, used, free, and (on macOS) purgeable
   space and local Time Machine snapshots.

2. **Scan with `dust`, never `du`** (fall back to `du` only when `dust` is
   unavailable). Batch the full privileged pass into **one** `sudo` shell call,
   passing `"$HOME"` as `$1` so root's shell does not re-expand it to
   `/var/root` or `/root`:

   ```sh
   # macOS
   sudo -v && sudo sh -c '
     dust -x -p -c -d 1 -n 40 /System/Volumes/Data
     dust -x -p -c -d 2 -n 60 -X "$1/Library/CloudStorage" "$1"
     dust -x -p -c -d 3 -n 60 /private/var
   ' _ "$HOME"

   # Linux
   sudo -v && sudo sh -c '
     dust -x -p -c -d 1 -n 40 /
     dust -x -p -c -d 2 -n 60 "$1"
     dust -x -p -c -d 3 -n 60 /var
   ' _ "$HOME"
   ```

   Always pass:
   - `-x` (`--limit-filesystem`): prevents crossing firmlinks (macOS) or
     pseudo/network mounts (Linux) and double-counting.
   - `-p` (full paths) and `-c` (no colors) for parseable output.
   - `-X <path>` (`--ignore-directory`) for cloud or FUSE mounts.
   - `-s` (apparent size) only when comparing against tools that report apparent
     size.

3. **Attribute accurately before ranking.**
   - CoW clones (APFS, Btrfs, XFS reflinks) and hardlinks inflate gross
     allocated size above true reclaimable space; label clone-heavy figures as
     gross ceilings.
   - On macOS, `purgeable` space is already included in reported free space;
     never count it again as reclaimable.
   - `/private/var/folders/<hash>/X` (macOS) and `/var/log/journal` or
     `/var/cache` (Linux) hold per-user or system caches; attribute per app or
     service before proposing.
   - Separate mounted volumes (external drives, sparsebundles, `/home` on a
     separate partition) need their own `-x` pass.
   - Swap, simulator dyld caches, and background builds move during an audit; if
     before/after deltas disagree, recheck `df` and name concurrent growth
     rather than overclaiming.

4. **Classify candidates** as reconstructible versus irreconstructible.
   - **Reconstructible:** package-manager caches (`bun pm cache rm` on Bun's
     cache—never `~/.local/share/bun/bin` or global CLI installs; `pnpm store
     prune`; `npm`/`uv`/`cargo` caches; `apt`/`pacman`/`dnf` caches), build
     artifacts (`node_modules`, `target`, `.build`, `dist`, `.turbo`, `.next`,
     Xcode `DerivedData`), superseded tool versions (`mise prune`, unused
     `rustup` toolchains), old installer downloads, old logs
     (`journalctl --vacuum-time`), and container build caches.
   - **Irreconstructible:** everything in the `SKILL.md` protected keep-list.

5. **Report** a ranked table with columns: target, size (noting gross clone
   ceilings), exact reclaim command, and risk or regrow likelihood. Provide a
   realistic safe-batch total rather than summing overlapping clones, note
   exclusions, and list the commands run.

## Cleanup (after explicit approval)

Run the approved deletions and the verification `df` read-back inside the same
privileged batch if root is needed. Prefer native reclamation commands over
`rm -rf`, use zsh arrays for multi-path commands, and note when CoW filesystems
(such as APFS) reclaim blocks asynchronously.
