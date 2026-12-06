---
description: >-
  Summarize uncommitted changes (`diff`), perform a thorough read-only
  self-review of staged or branch changes (`review`), or run an explicit
  review-fix-verify loop (`fix`) until clean or blocked. Use when the user asks
  to summarize a diff, review staged or branch changes for quality and codebase
  alignment, or review and fix issues before committing. Read-only by default.
name: review
---

# Review

Inspect changes rigorously for correctness, codebase alignment, completeness,
and risk. Read-only by default; mutate only in `fix` mode when the user
explicitly asks for fixes.

## Mode routing

| Mode               | Trigger                                                     | Authority                                                             |
| ------------------ | ----------------------------------------------------------- | --------------------------------------------------------------------- |
| `diff`             | User asks to summarize uncommitted changes                  | Read-only; brief thematic summary                                     |
| `review` (default) | User asks to review staged, working-tree, or branch changes | Read-only; severity-ranked findings and verdict                       |
| `fix`              | User explicitly asks to review _and fix_ issues             | Edits, re-stages intended hunks, runs checks; never commits or pushes |

Honor plan-only requests. For deep architectural or standards-conformance
audits, also load `engineering-discipline`.

## Gather context

1. Check working-tree state (`git status --short --untracked-files=all`) and
   project rules (`AGENTS.md`, `README.md`, or equivalent).
2. Select the diff matching the requested scope:
   - Staged changes (default for `review` / `fix`): `git diff --cached`
   - Uncommitted working tree (`diff` mode or when nothing is staged):
     `git diff` plus `git diff --cached` and safe inspection of relevant
     untracked files
   - Branch review: `git diff <base>...HEAD`
3. Read surrounding code, callers, consumers, and sibling cases — never judge a
   hunk in isolation. State coverage limits explicitly.

## Diff mode

Return a concise, bullet-point summary grouped by theme or module:

- What was added, changed, or removed (including relevant untracked files)
- The likely intent behind each group
- Notable risks or follow-ups to watch

## Review dimensions

Evaluate the scoped changes across six concrete dimensions:

- **Correctness:** intended behavior, edge cases, off-by-one/nullability bugs,
  explicit error handling.
- **Codebase alignment:** established patterns, naming, reuse of existing
  helpers/libraries, correct module placement per repo layout.
- **Readability:** intention-revealing names, straightforward control flow,
  comments only where rationale is non-obvious.
- **Maintainability:** hidden coupling, temporal dependencies, clean error
  propagation.
- **Completeness:** unresolved TODOs, missing exports, tests for new behavior,
  required documentation updates.
- **Risk:** regressions in existing callers, security/input validation/data
  exposure, performance regressions.

## Fix mode loop

Only when the user explicitly requests fixes:

1. Identify all concrete issues before editing so you perform **one
   comprehensive pass** rather than churning through tiny follow-ups.
2. Preserve all unrelated staged, unstaged, and untracked work — including
   partially staged files (stage only the intended repair hunks).
3. Run the most relevant repo checks (tests, typecheck, lint/hooks) for the
   touched code.
4. Re-inspect the updated diff and repeat only while Critical or Important
   issues remain.
5. Stop as soon as changes are ready to commit, only minor/nitpick items
   remain, or you are blocked by missing information or external constraints.

## Output format

1. **Overview:** brief summary of what the reviewed changes accomplish.
2. **Fixes made** (`fix` mode only): concrete issues fixed, file paths, brief
   rationale, and checks run.
3. **Findings:** file paths, line references, concrete issue, and severity
   (`Critical`, `Important`, `Minor`, `Nitpick`). If none remain, state that
   explicitly.
4. **Recommendations** (`review` mode): concrete fixes ordered by severity.
5. **Verdict:**
   - **Ready to commit**
   - **Minor improvements suggested**
   - **Improvements recommended** (`review` mode)
   - **Needs revision** (`review` mode) or **Blocked** (`fix` mode)

Keep feedback specific and actionable; prioritize substance over style unless
style impairs readability or violates repo checks.
