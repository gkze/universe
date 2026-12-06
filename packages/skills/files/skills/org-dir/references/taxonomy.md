# Deriving a taxonomy for the target

There is no built-in destination tree in `org-dir`. The tree is a property of
the directory being organized, not of the tool. Copying another root's layout —
or inventing a generic one — creates a parallel structure the user then has to
reconcile.

## Order of authority

1. **Existing folders in the target.** They encode decisions already made. An
   existing `Receipts/2026/` wins over any new proposal.
2. **Prior pass notes** in `<records>/`. They state naming rules, deliberate
   exceptions, and prior structural losses.
3. **Sibling conventions elsewhere in the same tree.** If a neighboring folder
   uses `YYYY-MM` subdirectories, match that convention.
4. **The content itself** — only when the three sources above say nothing.

Sibling convention outranks ad-hoc invention: a folder of statements belongs in
the layout its siblings already use.

## Recovering the tree

```sh
org-dir inventory "$target" --depth 2
ls -1A "$target"
find "$target/<records>" -name 'NOTE.md' 2>/dev/null | sort
```

Inventory reports the folder tree, file and byte counts per folder, loose files,
and the extension histogram. When a folder's purpose is unclear from its name,
inspect its contents before assuming.

## Proposing a tree for an unstructured directory

Keep it minimal and content-derived:

- Group by **what the file is** (invoice, contract, statement, photo, installer,
  source archive), not by where it came from or who sent it.
- Start with one level of nesting. Add a second level only when volume warrants
  it (for example a year or month folder for dated records, or a project folder
  when several files belong to one project).
- Use the user's own vocabulary from filenames, existing folders, and notes.
- Keep single-purpose folders for material that requires distinct handling:
  installers, source archives, and credential material.
- Do not create a folder for a single ambiguous file; leave it loose and note it
  in the plan.
- Do not create empty scaffolding folders; `org-dir apply` creates parent
  directories on the first move.

Present any proposed new folders in the plan with one-line rationales so the
user can adjust them before anything moves.

## Placement rules that generalize

- **Origin does not decide placement.** What the file is decides. An audit
  report unpacked from a contract-named archive belongs with audit evidence.
- **Owner decides the top split.** Work versus personal, project versus
  reference, source versus generated — follow the split already present in the
  target and stay consistent within the pass.
- **Installers and payloads stay whole.** File `.dmg`, `.pkg`, firmware images,
  plugin archives, and app bundles as single objects rather than unpacking them.
- **Reference material is its own class.** Papers, articles, exported docs, and
  notes stay separate from actionable records.
- **Seal credential-like material.** Place it in the target's existing
  vault-like folder (`700` on directory, `600` on files), re-read modes after
  the move, and never print secret values.
- **Keep version clusters together.** Splitting differing versions of the same
  document across folders breaks their relationship.

## Example settled layout

This illustrates the shape a settled intake directory can take, not a default to
copy onto unrelated targets:

```text
<intake>/
├── Work/
│   ├── Legal/           executed agreements, certificates, filings
│   ├── Finance/         invoices, vendor profiles, statements
│   ├── Operations/      network plans, registrations, facilities
│   ├── Compliance/      audit reports, representations
│   └── Exports/         analytics and system exports, logs
├── Personal/
│   ├── Tax/             tax filings, payroll statements
│   ├── Vault/           sealed credential material (mode 700/600)
│   ├── Identity/        identity and health records
│   └── Finance/         personal statements and receipts
├── Media/               Video/, Audio/, Images/{Screenshots,Photos,Graphics}
├── Reference/           papers, specs, articles, tooling notes
├── Projects/            source trees and project archives
├── Installers/          DMGs, PKGs, firmware, plugins
└── .org-dir/            pass records and quarantines
```

Transferable lessons from past runs:

- **A filename is not evidence.** Always inspect content before classifying.
- **Near-duplicates are usually versions.** Same capture in a different encoding
  or the same export from a later date: keep both and record why.
- **Prior records can be wrong.** If an older note contradicts its own log or
  disk state, report that discrepancy in the *new* note rather than rewriting
  historical records.
