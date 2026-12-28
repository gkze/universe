---
description: >-
  Commit current changes in the current git repository, run relevant checks,
  and push the branch. Use when the user explicitly asks to commit and push,
  optionally scoping the commit to named paths. Never commits or pushes
  without an explicit user request.
disable-model-invocation: true
name: commit-push
---

# Commit and push

Commit and push all uncommitted changes in the current git repository, or limit
the work to the paths in the user input if paths were provided. If a requested
commit triggers repository hooks or generators that update derived artifacts
(for example generated API clients, type declarations, or lockfile metadata),
include those generated files in the same commit when they are a direct
consequence of the intended change, contain no secrets, and fit the user's
explicit scope. If a required output conflicts with a restriction or includes
unrelated edits, stop and ask before including it.

## Gather context

Run:

- `git status`
- `git diff` (unstaged)
- `git diff --cached` (staged)
- `git log -5 --oneline` (commit style)
- `git rev-parse --abbrev-ref HEAD` (current branch)

Also read `AGENTS.md`, `CONTRIBUTING.md`, and `README.md` for commit style,
branch naming, and required checks.

## Prepare and commit

1. Review changes for secrets or generated files. If anything looks sensitive,
   for example `.env`, credentials, or keys, stop and ask the user how to
   proceed.
2. Stage only intended changes. For a scoped request, preserve unrelated
   staged and unstaged edits. Use `git commit --only -- <paths>` only when
   the full working copies of those paths belong in the commit.
3. Run relevant checks/tests for touched areas before committing.
4. Draft a concise commit message in this repository's style that explains the
   why, for example Conventional Commits where the repository requires it.
5. Preview the exact commit with `git commit --dry-run` and the intended
   path options. Stop if the scope cannot be isolated. Commit with hooks
   enabled and verify the resulting diff and working tree before pushing.

If hooks fail, fix the underlying issue and create a new commit. Do not amend
unless explicitly requested.

## Push

1. Confirm the current branch, destination, and outgoing commits. Stop if
   the destination is ambiguous or the push would include unrelated work.
2. Before pushing, check whether any existing PR for the current branch has
   already been merged. If it has, stop and ask whether to create a fresh branch
   instead of reusing the old one.
3. Push the branch once, using `-u` if it lacks an upstream. Never force-push
   unless explicitly requested.

## PR body hygiene

When creating or updating a pull request body, write Markdown through
`--body-file`, stdin, or a structured API call. Do not pass Markdown through an
inline shell `--body "..."` argument, because backticks and command snippets can
be interpreted by the shell before GitHub receives the body.

If the body contains Markdown code spans, commands, or other shell-sensitive
text, read it back with `gh pr view --json body` after create or edit before
reporting success.

## Report back

Reply with:

- Commit hash and message
- Branch and remote pushed
- Checks/tests run
- Any files intentionally skipped
