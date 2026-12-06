---
description: >-
  Commit and push changes (`commit-push`) or package a dirty worktree into a
  branch, commit, push, and pull request (`pr`), with optional path scoping,
  issue-tracker linking, and auto-merge. Use when the user asks to commit and
  push, ship work, open a PR from current changes, or package a subset of paths
  into a PR. Never commits or pushes without an explicit user request.
disable-model-invocation: true
name: ship
---

# Ship

Package working-tree changes safely into commits, branches, and pull requests
while preserving repository conventions, hook hygiene, and clean Markdown PR
bodies.

## Scopes and inputs

- **`commit-push`** — stage intended changes, run checks, commit, and push the
  current branch.
- **`pr`** — full ship flow: ensure branch naming, stage, verify, commit, push,
  open or update a PR, and optionally link an issue or enable auto-merge.

Optional user inputs:

- **Path filter** (`paths=a.ts,b.ts` or explicit file list): restrict staging,
  targeted checks, and commit/PR scope to those paths.
- **Issue ID** (for example `ENG-123` or GitHub `#42`): link the branch/PR to
  that issue (use `executor` for connected external trackers such as Linear
  when issue lookup or creation is requested).
- **Auto-merge** (`auto-merge=true|false`, default `false`): request
  `gh pr merge --auto` after PR creation when supported by the repo.

## Step 1 — gather context and safety checks

Inspect the repository state before touching anything:

```sh
git status --short --untracked-files=all
git diff
git diff --cached
git log -5 --oneline
git branch --show-current
```

Also read `AGENTS.md`, `CONTRIBUTING.md`, or `README.md` for commit style
(for example Conventional Commits), branch naming, and required checks.

**Pre-commit safety gates:**

- **Secrets check:** stop and ask before staging anything resembling `.env`,
  private keys, tokens, credentials, or private personal data.
- **Merged-PR guard:** before pushing, check whether an existing PR for the
  current branch is already merged via `gh pr list --head <branch> --state
  merged`. If it is, do not push onto the old branch; create a fresh branch
  instead (or ask the user in `commit-push` mode).

## Step 2 — branch setup for pull requests

1. Follow the repository's branch naming convention (for example
   `<initials>/<issue-id>-<short-slug>` or `feat/<short-slug>`). Derive user
   initials from `git config user.name` if the repo convention calls for them.
2. If on `main`, detached `HEAD`, or a generic/merged branch, create and switch
   to the target branch without rewriting existing commits.

## Step 3 — stage, verify, and commit

1. Stage the intended changes (scoped to `paths=...` when provided). If repo
   hooks or code generators update derived artifacts (generated clients,
   lockfiles, type declarations) as a direct consequence of the staged change
   and they contain no secrets, review and stage them in the same commit.
2. Run the most relevant checks/tests for touched areas before committing.
3. Draft a concise commit message matching repository style that explains
   _why_, not just _what_.
4. Commit **without** `--no-verify`. If hooks fail, fix the underlying issue
   and create a new commit; never amend unless explicitly requested.

## Step 4 — push and pull request

1. Push the branch (`git push -u origin HEAD` if no upstream exists). Never
   force-push unless explicitly requested.
2. Create or update the PR with `gh pr create` / `gh pr edit`:
   - Include clear `## Summary` and `## Test plan` sections (plus issue link
     section when tracking an issue).
   - **PR body hygiene:** always pass Markdown bodies via `--body-file`, stdin
     (`--body-file -`), or structured API JSON — never an inline shell
     `--body "..."` string where backticks or `$` can be expanded by the shell.
   - When the body contains code spans, commands, or shell-sensitive text,
     verify the rendered body with `gh pr view --json body` before reporting
     success.
3. If an issue tracker item is linked, attach the PR URL to it.
4. If `auto-merge=true`, run `gh pr merge --auto` and report clearly if the
   repository rejects auto-merge.
5. Open the PR URL only if requested or part of the user's stated ship flow
   (`open <pr-url>`).

## Report back

Summarize concisely:

- Branch name and remote pushed
- Commit hash and message
- PR URL and issue link (if applicable)
- Checks/tests run
- Any files intentionally skipped, derived artifacts included, or auto-merge
  outcome
