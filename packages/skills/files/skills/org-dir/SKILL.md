---
description: >-
  Organize, file, sort, dedupe, and unpack a named directory by reading file
  contents rather than filenames. Use when the user asks to organize, tidy,
  sort, clean up, file, dedupe, unpack, or verify a prior reorganization in a
  specific folder (for example Downloads, an intake folder, a project's
  documents directory, or an external disk folder). Takes the target directory
  as an explicit argument, classifies by content, quarantines instead of
  deleting, and records every move in a reversible moves.tsv. Refuses system,
  home, cloud-synced, and git roots. Propose first; apply only after explicit
  user approval.
name: org-dir
---

# Organize a directory

One target directory, one pass, one authorization boundary. The target is an
explicit argument — never assumed. If the user did not name a directory, ask
which one; do not default to `~/Downloads` or the current working directory.

The first deliverable is always a plan: a table of every item, what it actually
is, and where it goes. Nothing moves until the user approves that plan. One
approval covers that pass (filing loose files, quarantining byte-identical
duplicates, extracting document archives); it does not cover a second directory,
deletions, or roots the user did not see.

## Invocation

The deterministic CLI is installed at `org-dir` (`~/.local/bin/org-dir`):

```sh
org-dir guard     <target>                  # validate safety of target root
org-dir inventory <target> [--depth 2]      # shape, tree, loose files, extensions
org-dir dupes     <target>                  # byte-identical groups
org-dir versions  <target>                  # same normalized name, differing bytes
org-dir apply     <target> --plan <plan.tsv> [--yes]
org-dir verify    <target> --plan <plan.tsv>
```

`--records NAME` sets the records directory inside the target (default
`.org-dir`). Pass `--records Archive` only to continue an existing `Archive/`
history that `guard` or `inventory` detects.

## Hard invariants

1. **Never delete.** Duplicates and junk move to a dated quarantine inside the
   target's records directory (`<target>/<records>/<pass>/quarantine/`),
   preserving relative paths so restoration is one `mv`. Never move items to
   `~/.Trash`; verify quarantine contents independently with `find`, never from
   an exit status alone.
2. **Stay inside the target.** Every `src` and `dst` in a plan resolves under
   the target root; the applier blocks rows that escape.
3. **Never follow symlinks.** Symlinks are skipped in inventory, reported by
   name, and blocked as plan sources.
4. **Never overwrite.** A destination collision is a decision, not a silent
   suffix. Default to blocking that row and naming the collision.
5. **Classify by content, not filename.** Open and inspect files before filing;
   filenames frequently misrepresent content (for example a corporate filing
   named like an insurance certificate, or a generic scan name hiding an
   identity document).
6. **Recover the layout, do not invent it.** The target's existing folders and
   prior pass notes are the taxonomy (see `references/taxonomy.md`). Extend
   deliberately rather than building a parallel tree.
7. **Seal secrets and never print values.** Move credential files into an
   existing vault-like folder, set directory mode `700` and file mode `600`,
   and re-read modes after the move. Report only paths and classifications.
8. **Conserve and account.** File counts before must reconcile with file counts
   after; report any discrepancy rather than rounding it away.

## Refused targets

`org-dir guard` refuses unsafe roots and explains why. Do not work around a
refusal silently. A user who explicitly names a cloud-synced or project root can
override with `--allow-synced` or `--allow-project`, and the override must be
recorded in the pass note.

| Target                                                                                                    | Why                                                                                            |
| --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `/`, `/System`, `/Library`, `/Applications`, `/usr`, `/etc`, `/var`, `/tmp`, `/Volumes`, `/Users`         | System or shared roots; not user-owned content                                                 |
| `~` itself                                                                                                | Home layout is OS convention (`Library`, `Documents`, `Desktop`); name a specific subdirectory |
| `~/Library`, `~/.ssh`, `~/.config`, `~/.local`, `~/.cache`, `~/.agents`, `~/.Trash`, and similar dotfiles | Owned by the OS or an application; filing fights the owner                                     |
| Anything resolving under `~/Library/CloudStorage` or iCloud (`Mobile Documents`)                          | Cloud-synced provider state, often shared; requires explicit `--allow-synced`                  |
| `*.app`, `*.framework`, `*.bundle`, `*.photoslibrary`, disk images                                        | Opaque bundles or images, not loose document folders                                           |
| A directory containing `.git`                                                                             | Version control owns those paths; requires explicit `--allow-project`                          |
| Missing, non-directory, unreadable, or non-writable paths                                                 | Nothing safe to organize                                                                       |

## Workflow

Follow these steps in order for each target directory.

### Step 0 — guard and recover authority

```sh
org-dir guard "$target"
org-dir inventory "$target" --depth 2
find "$target/<records>" -name 'NOTE.md' -maxdepth 2 2>/dev/null | sort
```

Read every prior `NOTE.md` first: they record the layout, naming rules,
deliberate exceptions, and prior losses. If a prior pass recorded a destination
that no longer exists, report that before filing.

### Step 1 — inspect inventory

Review the folder tree, loose files, excluded tooling directories
(`node_modules`, `.git`, `__pycache__`, app bundles), symlinks, and extension
histogram before opening individual files. Check host tool availability rather
than assuming GNU vs BSD flags or Spotlight indexing state.

### Step 2 — classify by content

Use the cheapest read-only probe first, then escalate:

| Kind                     | Probe                                                                                                            |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Text, code, config, logs | `head -c 1200`, then targeted `rg` for identifying strings                                                       |
| CSV / JSON               | Header row and row count; JSON top-level keys and schema hints                                                   |
| PDF                      | `pdftotext` if installed, or render a thumbnail (`qlmanage -t -s 1200 -o /tmp/<pass>-scan file.pdf`) and inspect |
| Image                    | Inspect directly; `sips -g pixelWidth -g pixelHeight`; convert HEIC via `sips -s format jpeg -Z 1200`            |
| Video                    | `ffprobe` for duration/streams, then `ffmpeg -ss <n> -frames:v 1` to inspect a frame                             |
| Zip / tar                | `unzip -l` / `tar -tzf`; extract only when members are documents                                                 |
| `.dmg` / app zip         | `Contents/Info.plist` `CFBundleShortVersionString` compared against installed apps                               |
| Unknown binary           | `file`, size, and sibling conventions                                                                            |

Write temporary probe renders under `/tmp/<pass>-scan/`, never inside the
target. Never `chmod`, rename, or tidy while probing.

### Step 3 — duplicates and versions

```sh
org-dir dupes    "$target"
org-dir versions "$target"
```

- **Byte-identical group:** keep one canonical copy (prefer the cleanly named
  original over a `(1)` copy suffix, and the newest export over identical older
  copies), and quarantine the rest.
- **Same normalized name with different bytes:** this is a **version**, not a
  duplicate. Keep both and record the cluster as deliberate.
- Quarantine an archive only when every member is byte-identical to an already
  extracted tree.

### Step 4 — derive taxonomy and handle archives

Follow `references/taxonomy.md` to recover the existing folder structure (or
propose a minimal content-derived tree when none exists). Extract document
archives and file each member by its own content, not by the archive's name.
Leave payload archives (app bundles, firmware images, plugin jars) packed.

### Step 5 — write the plan and dry-run

Write `<target>/<records>/<pass>/moves.tsv` using `references/records.md`, then
dry-run and present the table to the user:

```sh
org-dir apply "$target" --plan "$plan"
```

Before requesting approval, explicitly flag structural gaps, missing
destinations, credential material, collisions, unusually large items, and files
whose content contradicts their filename.

### Step 6 — apply, verify, and record

Only after explicit user approval:

```sh
org-dir apply  "$target" --plan "$plan" --yes
org-dir verify "$target" --plan "$plan"
```

Then verify state independently (`ls -1A "$target"`, per-directory file counts
and sizes, quarantine count). Remove empty source directories only after
confirming zero content files remain (deleting `.DS_Store` inside a collapsing
empty folder is permitted, never content files).

Write `<target>/<records>/<pass>/NOTE.md` using the template in
`references/records.md`, including verification arithmetic and any structural
losses observed before this pass.

## Boundaries

- `audit-system` owns disk-space ranking (`volume`), uninstalled-app residue
  (`orphans`), CPU/RAM shedding (`load`), and TCC privacy lists (`tcc`).
  `org-dir` owns placement inside one user-named directory and the reversible
  record of where items went.
- Reclaiming disk space is not the objective; do not propose deleting files.
- Two directories mean two passes, two plans, and two approvals.
- Never file items outside the target root; if a directory is local while a
  sibling is cloud-synced, keep moves inside the target.
