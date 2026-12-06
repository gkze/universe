# Records and plan schema

This document specifies the pass directory layout, plan TSV schema, and
`NOTE.md` template used by `org-dir`.

## Where records live

Each pass writes into a records directory inside the target itself:

```text
<target>/
├── <content folders>/
└── .org-dir/                     records directory (default; --records overrides)
    ├── 2026-10-27/               one folder per pass
    │   ├── NOTE.md
    │   ├── moves.tsv
    │   ├── moves.applied.tsv
    │   └── quarantine/           relative paths preserved
    └── 2026-11-02/
```

Naming rules:

- **Records directory:** `.org-dir` by default. Use `--records Archive` only for
  roots that already store pass records under `Archive/` (`guard` and
  `inventory` print a note when they detect an existing `Archive/` history).
- **Pass folder:** `YYYY-MM-DD`, or `<name>-YYYY-MM-DD` when running a second
  pass on the same day or naming a themed pass.
- **Quarantine:** `<pass>/quarantine/<path relative to target>` so restoring any
  item is a single `mv`.

## Plan and moves table

Tab-separated values with a header. One row per file so the pass reverses row by
row:

```tsv
action	src	dst	reason	mode
move	/t/inv.pdf	/t/Work/Finance/inv.pdf	vendor invoice	-
quarantine	/t/cert_copy.pdf	/t/.org-dir/2026-10-27/quarantine/cert.pdf	dup	-
extract	/t/audit.zip	/t/Work/Compliance/2026	audit report + letter	-
chmod	/t/Personal/Vault/creds.txt	-	credential material	600
```

| Field    | Meaning                                                                    |
| -------- | -------------------------------------------------------------------------- |
| `action` | `move`, `quarantine`, `extract`, or `chmod`                                |
| `src`    | Absolute source path; for `extract`, the archive path                      |
| `dst`    | Absolute destination path; `extract` takes a directory; `chmod` uses `-`   |
| `reason` | Single-line, content-based justification for this placement                |
| `mode`   | Octal permission string for `chmod` (and optionally `move`); `-` otherwise |

Rules enforced by `org-dir apply`:

- `src` and `dst` must resolve inside the target root.
- `src` must not be a symlink.
- `dst` must be absolute and must not already exist; collisions are blocked
  unless `reason` ends with `[suffix]`.
- `dst` must not sit inside `src`.
- A `quarantine` destination must resolve inside `<target>/<records>/`.
- `extract` supports `.zip`, `.tar`, `.tar.gz`, and `.tgz`.
- Dry run is the default; `--yes` is required to modify the filesystem.
- Every executed row is logged to `<plan>.applied.tsv` with its source size and
  status, and `org-dir verify` reconciles destinations against that log.
- `apply --yes` fails closed if `<plan>.applied.tsv` already exists; create a
  new pass or plan file instead of re-applying an executed plan.

Exit codes: `0` clean, `1` failure (refused target, bad usage, missing or
malformed plan/log, execution error, or verification mismatch).

`verify` separates two outcomes:

- **Problem (fails the run):** a row marked `ok` that cannot be reconciled
  (missing destination, source still present, size or mode mismatch, or path
  outside the root), or a row whose execution failed.
- **Not applied (informational):** a row blocked at validation time or skipped
  on collision; its source was untouched.

## Pass note template

Write `<records>/<pass>/NOTE.md` using this structure:

```markdown
# <Pass name> — YYYY-MM-DD

Goal in one sentence. Executed with `moves.tsv` (N rows: X moved, Y
quarantined, Z extracted, M chmod). **Nothing was deleted and nothing was
overwritten** — or state any explicit exception.

## Target and layout

What the directory was, what it now is, and which folders existed before this
pass versus which folders this pass created.

| Path | Size | Files | Contents |
| ---- | ---- | ----- | -------- |

## Classification applied

- `<file>` -> `<destination>` — what it is, and the evidence for it

## Duplicates quarantined

| Item | Reason |
| ---- | ------ |

## Retained deliberately (bytes differ)

| Folder | Cluster |
| ------ | ------- |

## Permissions

Directory and file modes set, re-read after the move.

## Verification

Per-directory file counts before and after, with closing arithmetic.

## Structural losses

Anything already absent before this pass — missing directories, superseded
archives, or prior-note discrepancies — plus the searches that ruled out
recovery.

## Reversing this

`moves.tsv` reverses row by row; reverse-move rows last-first.
`moves.applied.tsv` records each executed row's source size and status.
```

## Preserving historical records

Never rewrite an earlier pass's `NOTE.md` or `moves.tsv` to match a newer
schema. Historical records are evidence even when inaccurate; document any
discrepancy in the _new_ pass note instead.
