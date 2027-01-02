---
description: >
  Apply the user-level Engineering Discipline to implementation, alignment
  passes, design, debugging, testing, performance work, refactoring, or
  conformance review. Use when the user explicitly names this skill or asks to
  apply Engineering Discipline to the current task.
name: engineering-discipline
---

# Engineering discipline

Run this workflow when the user explicitly invokes this skill or asks to apply
Engineering Discipline. Mentioning the skill applies the standard to the current
task; it never silently converts an edit into a read-only review or authorizes
extra actions (commits, pushes, PR comments, issue edits). The underlying
standard in `references/engineering-discipline.md` applies by default wherever
standing instructions load it (`ED-A.0`); this skill activates the structured
workflow below.

Pick the mode that matches the user's request:

- **Implementation or repair:** Build or fix within authorized scope, enforcing
  the standard as you go.
- **Alignment pass:** Audit the current changeset or codebase against the
  standard, repair material defects (including factoring defects under `ED-2.7`)
  within authorized scope, and re-verify.
- **Read-only analysis, planning, or conformance review:** Inspect and report
  without mutating repository files or running mutating checks.

If the user invokes the skill with no extra instructions, apply it to the
established task context. If no target exists yet, ask what to apply it to.

## Authority and source

1. Read `references/engineering-discipline.md` in full before starting. It is
   the single authoritative standard.
2. Follow the authority order (`ED-A.1`–`ED-A.5`). An explicit task contract or
   repository rule can narrow the approach, but never silently erases an
   engineering risk.
3. Preserve authorization boundaries. Read-only tasks stay strictly read-only;
   implementation and alignment passes touch only authorized scope.
4. If the standard cannot be read, never reconstruct it from memory. State the
   missing source and resulting limitation; for a review, return `inconclusive`.

## Calibrate ceremony to risk

Match workflow overhead to task risk and irreversibility instead of applying
uniform ceremony to every change:

- **Focused / localized work** (single invariant, clear scope, easily
  reversible): trace callers and owning invariant, apply matching `ED-*` rules
  including factoring (`ED-2.7`), no-unrequested-compat (`ED-2.8`), and
  no-scratch-fossils (`ED-2.9`), verify at the cheapest faithful layer, and
  report concisely.
- **Substantial, cross-boundary, or high-risk work** (multiple modules, public
  or stored contracts, concurrency/recovery, security/trust boundaries, or any
  alignment pass or conformance review): maintain the task-contract ledger
  below, run the full relevant final check (`ED-F.1`–`ED-F.10`), and use a fresh
  review subagent when available.

## Resolve scope and ambiguity

1. Establish the exact outcome, target, and boundary. For a change review or
   alignment pass, identify the exact change set and comparison base—never guess
   a branch or base when it can be checked.
2. When inspecting a working tree, include staged, unstaged, and untracked
   files. Note pre-existing changes and never attribute them to the current task
   without evidence.
3. Read relevant repository instructions, specs, implementation, tests,
   contract-bearing docs, and generated-source authorities.
4. Handle ambiguity by reversibility:
   - **Low-cost, reversible ambiguity:** state your interpretation before acting
     and proceed.
   - **High-impact or irreversible ambiguity** (breaking public or stored
     contracts, data migrations, security/authorization policy, or unresolved
     conflicts between higher-authority requirements): stop and ask before
     mutating or deciding.
5. State material exclusions and evidence gaps, and bound your claims
   accordingly. Return `inconclusive` on a review when gaps prevent a
   responsible conformance judgment.

## Maintain the task contract

For substantial, multi-turn, or high-risk work, keep a concise ledger of:

- requested outcome and acceptance criteria;
- architectural constraints, their sources, and how to detect a violation
  (`ED-1.6`, `ED-8.7`);
- settled constraints, decisions, and explicit budgets (resource, latency,
  compatibility, verification—a passing check never satisfies an unmeasured
  budget);
- provisional choices, their exit conditions, and unresolved questions.

Update the ledger when requirements or decisions change. Carry it through
handoffs and re-read it after context compaction. Never re-ask for information
the user already gave.

Before extending a provisional approach and at each affected milestone, compare
the actual consumer path with the ledger (`ED-F.10`). Recheck the original
sources if intent is unclear. Distinguish an authorized change of direction
from a deviation or an unverified assumption. Apply the scope and ambiguity
rules above before continuing dependent work.

## Working method

1. **Trace before acting.** Understand callers, data and trust boundaries, state
   transitions, side effects, failure and recovery paths, supported consumers,
   and generated projections far enough to locate the owning invariant.
2. **Route to relevant `ED-*` rules.** Use the domain map in
   `references/engineering-discipline.md` to select rules matching the affected
   risks and mark material non-applicable final-check items explicitly—never
   manufacture findings just to cite rules. On code changes or reviews, always
   run the factoring check (`ED-2.7`, `ED-F.8`), enforce no-unrequested-compat
   (`ED-2.8`), and strip uncommitted development-loop fossils (`ED-2.9`).
3. **Falsify with concrete counterexamples.** Try to break your own change or
   hypothesis before declaring done. Every finding needs a reachable or
   contract-relevant violation or concrete maintainability defect—never
   stylistic preference or speculation. Factoring findings may cite demonstrable
   maintenance cost or duplicated semantic authority even without an active
   runtime bug, backed by ownership, call-site, or capability evidence
   (`ED-2.7`, `ED-F.8`).
4. **Fix or report according to mode.** In implementation or alignment passes,
   fix material defects within authorized scope. In read-only modes, report them
   with evidence and repair directions. Run proportionate checks at the cheapest
   faithful layers, keeping checks non-mutating for read-only tasks, and
   reinspect the workspace afterward for validation side effects.
5. **Use fresh review on high-risk changes.** When an independent review
   subagent or multi-model council is available for large or high-risk work,
   pass each reviewer the exact scope, canonical standard, and governing
   requirements. Give review council members independent full-scope review so
   models catch each other's blind spots rather than sharding files across them
   (reserve sharding for parallel mechanical implementation or extraction). Ask
   them to trace the consumer path independently and flag drift even if tests
   pass. Verify findings yourself before adopting them.
6. **Hold rule-derived design positions (no sycophantic retreat).** When a
   design choice is challenged by a probing or leading question, state the
   governing decision rule in three sentences or fewer and score the candidate
   models against concrete discriminator cases before revising a position. Never
   flip a technical conclusion solely to agree.
7. **Separate documented deviations.** Record higher-authority exceptions and
   their evidence separately from violations.

## Evidence and verification hygiene

- Separate what you **inspected**, what you **executed**, and what you
  **verified at a consumer boundary**.
- Separate "not found in my sample" from "does not exist," and settled
  requirements from assumptions.
- Before claiming something is impossible, unsupported, absent, or newly
  necessary, check the authoritative source and at least one plausible
  alternative; inspect existing owners, helpers, dependencies, and prior design
  decisions first. If unavailable, label the claim unverified.
- Name the exact boundary each check exercised. A unit suite, static inspection,
  or DOM check does not verify rendered UI, a deployed consumer, a live provider
  integration, or a lifecycle contract. When user-visible behavior is the
  contract, exercise the real artifact or explicitly report it as unverified.
- Run cited checks against a frozen, identifiable revision. Never edit files
  while a suite you plan to cite is running; rerun affected checks after any
  fix. Report exercised boundary, result, and unverified remainder separately.

## Review findings

Classify review findings and unresolved defects by severity:

- **P0:** Immediate catastrophic harm, data loss, security compromise, or
  system-wide blocker.
- **P1:** High-impact correctness, security, integrity, or compatibility defect
  that should block acceptance.
- **P2:** Material defect with narrower impact or credible future failure in
  supported behavior.
- **P3:** Low-impact but concrete maintainability, observability, or contract
  defect worth fixing.

Every finding must include:

- violated `ED-*` rule ID(s);
- tightest available file and line, symbol, or document-section location;
- concrete triggering scenario or counterexample;
- resulting impact; and
- smallest coherent repair direction.

Never emit a finding without sufficient evidence—place uncertainty and
unverified risk in limitations instead.

## Output

Match the response to the mode:

- **Implementation or alignment pass:** Summarize the result, task-contract
  status (verified at which boundary, unverified, or N/A), validation run,
  remaining defects, and limitations.
- **Design, planning, or debugging:** Deliver the requested artifact or
  evidence-based conclusions, including material tradeoffs and uncertainty. Cite
  `ED-*` rules where they explain a decision, defect, or deviation; never force
  a formal review template onto non-review tasks.
- **Conformance review:** Report in this exact order:
  1. **Reviewed scope:** target, comparison base, included change types, and
     material exclusions.
  2. **Verdict:** `conforms on reviewed scope`, `does not conform`, or
     `inconclusive`.
  3. **Findings:** ordered P0–P3, each starting with `[severity] [rule ID]
     location`, followed by scenario, impact, and repair (or `none`).
  4. **Documented deviations:** higher-authority exceptions and evidence, or
     `none`.
  5. **Validation and workspace effects:** checks run, results, and any files or
     state touched.
  6. **Residual risk and limitations:** untested boundaries, missing evidence,
     and remaining uncertainty.

Never claim universal or repository-wide compliance from a bounded review.
