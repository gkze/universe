---
description: >-
  Find prior agent sessions or reconcile a project's task history with its
  current authoritative state before deciding what to do next. Use when the
  user asks to locate a past task or thread (`find`), resume prior work,
  reconstruct what was decided or left unfinished, or verify whether past
  agent work still matches current repository and tracker state (`resume`).
  Read-only by default.
name: reorient
---

# Reorient

Recover the thread of prior work without treating an old conversation as proof
of current reality. This skill is read-only by default.

## Modes

- **`find`** — locate and rank prior root tasks from a topic, project, path,
  time window, identifier, or remembered phrase.
- **`resume`** (default) — reconstruct the original goal and reconcile relevant
  task history against current authoritative repository and tracker state.

Use `resume` unless the request is strictly to locate a prior session.

## Inputs

Accept whatever context the user provides: topic or remembered wording,
repository or filesystem scope, approximate date range, branch/PR/issue/incident
identifiers, and desired depth (candidate list, concise orientation, or full
reconstruction). State consequential scope or identity assumptions explicitly
rather than silently widening the search.

## Workflow

1. **Establish scope.** Confirm the project, time window, and which checkout or
   environment represents current state.
2. **Search prior task sources.** Inspect available agent session registries
   and transcripts (for example Antigravity brain transcripts, Claude Code,
   Codex, or Cursor session stores). Prefer root tasks, associate delegated
   subagent work with its parent, and deduplicate aliases or copied handoffs.
3. **Rank (`find`) or reconstruct (`resume`).**
   - In `find` mode, rank candidates by path, identifiers, dates, wording, and
     artifact links — never by title similarity alone.
   - In `resume` mode, read enough of the strongest trail to recover the
     original objective, constraints, decisions, attempted work, validation,
     and open items.
4. **Refresh authoritative current state.** Verify present reality from live
   sources: working tree (`git status`, `git log`), documentation, open or
   merged PRs, CI/check results, and issue or provider state (preferring
   `executor` for connected external SaaS trackers). Historical transcripts are
   evidence of intent and past observation, not present-state truth.
5. **Reconcile history against reality.** Classify each work item as
   `completed`, `in flight`, `superseded`, `abandoned`, `blocked`,
   `contradicted`, or `unknown`. Keep implementation, testing, review, merge,
   deployment, and closure distinct when they matter.
6. **Propose the smallest concrete next action**, including prerequisites and
   any decision that belongs to the user.

## Authority gates

Finding and reconciling are strictly read-only. Do not edit files, mutate
issues or PRs, send messages, commit, push, merge, or deploy unless the user
separately authorizes that action. Asking to "resume" authorizes context
recovery and a concrete proposal, not execution.

## Output contract

- **For `find`**, return a compact ranked table: task locator & project, last
  meaningful activity date, match reason, last evidenced state, and confidence
  or ambiguity.
- **For `resume`**, return:
  1. **Original goal and constraints**
  2. **Current authoritative snapshot**
  3. **Progress reconciliation** (completed, in flight, superseded/abandoned,
     blocked, unknown)
  4. **Contradictions or stale assumptions**
  5. **Recommended next action**
  6. **Evidence** (stable locators and observation times for decisive claims)

Label claims as `confirmed`, `historical`, `inferred`, or `unknown`. Prefer
stable paths and links over long quotations, and never print secret values.

## Validation

Before replying:

- verify every selected task matches the intended project and time window;
- deduplicate parent/child subagent roots;
- read decisive task content rather than relying on titles or snippets;
- refresh cheap, drift-prone live state (current branch, working tree, PR/issue
  status) and keep unavailable evidence explicitly `unknown`.
