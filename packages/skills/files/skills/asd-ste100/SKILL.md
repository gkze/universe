---
description: >-
  Apply and audit ASD-STE100 Issue 9 in technical documentation, code comments,
  runbooks, error messages, and reports. Use for STE or Simplified Technical
  English requests.
name: asd-ste100
---

# ASD-STE100

Use this workflow to write, rewrite, or audit technical text.

## Authority and limits

- Treat ASD-STE100 Issue 9, dated 2025-01-15, as the source authority.
- Read [references/rules.md](references/rules.md) when you apply this skill. It
  includes source locations and important exceptions.
- Consult the full rule explanations and the official dictionary for a strict
  audit. A summary or checker is not sufficient.
- Use an available official Issue 9 copy. The page map is in the reference.
- If the source is unavailable, continue with a limited review and state which
  checks are not verified.
- Do not reproduce the official dictionary or long passages from the standard.
- Do not claim certification or guaranteed compliance. A complete review needs
  contextual dictionary checks and technical review, not only a word list.
- State that this skill is an unofficial aid when the user asks about
  compliance.
- Distinguish the 53 writing rules, the eight general recommendations, and the
  local software conventions below.
- STE does not prescribe document formatting, abbreviation systems, or how to
  display measurement units. Use the applicable publication directives.

## Workflow

1. Read the request and the source text.
2. Select the task: write, rewrite, or audit.
3. Identify procedural text, descriptive text, notes, safety instructions, and
   fixed quotations.
4. Mark technical text that must not change.
5. Select one technical noun for each item or concept.
6. Select one wording for each repeated action.
7. Apply the applicable rules from [references/rules.md](references/rules.md).
8. Run the structural checker on each passage type.
9. Check all editable words in context, including their forms, meanings, parts
   of speech, and dictionary help. Validate technical terms by category.
10. Deliver the text and state all limits of the review.

## Core rules summary

See [references/rules.md](references/rules.md) for all 53 rules, eight general
recommendations, and exceptions. Key limits at a glance:

| Text type   | Main form                                                                 | Limit    |
| ----------- | ------------------------------------------------------------------------- | -------- |
| Procedural  | Imperative (one instruction per sentence; condition before command).      | 20 words |
| Descriptive | Simple present, past, or future (one topic per paragraph, ≤ 6 sentences). | 25 words |
| Safety      | Risk level + preventive condition/command + explanation.                  | 20 words |

Core constraints: active voice (passive only in descriptive text when agent is
unknown), simple verb forms, no contractions or semicolons, `-ing` only as an
approved word or technical noun/modifier, multi-word nouns ≤ 3 words (except
Rule 2.2), one technical noun per item, one wording per repeated action, and no
required actions or limits in notes.

## Protected technical text

During wording-only edits, leave executable code, identifiers, commands, flags,
paths, API/config keys, proper nouns, and source-evidence quotes unchanged
(edit comments/errors/UI text only when selected, preserving syntax and
behavior). Word counts follow Rules 8.4–8.7 by meaning: fixed quotations and
parenthetical text each count as one word in the enclosing sentence (check
parentheticals separately); do not treat linked/code-styled prose as one word
without a valid exception.

## Software text conventions

Local conventions (not STE rules): treat comments as descriptive unless
imperative; comment only to explain reason, invariant, limit, or safety
condition (never restate code); state ordinary errors as error → known cause →
corrective action (never invent a cause); put conditions and warnings before
runbook commands; preserve program behavior during wording-only tasks.

## Structural checker

Run the checker on one text type at a time:

```sh
ste-check-structure --mode procedural path/to/file.md
ste-check-structure --mode descriptive path/to/file.md
```

Pipe a short passage to the checker when a file contains mixed text:

```sh
printf '%s\n' 'If the build fails, read the log.' \
  | ste-check-structure --mode procedural
```

The checker finds candidates in plain text and simple Markdown. It does not
check the official dictionary or prove compliance. Review every candidate before
reporting a violation. Manually check text classification, sentence boundaries,
word-count exceptions, lists, tables, grammar, terminology, safety, and meaning.
Do not infer a passive construction solely from an adjective after `be`,
`become`, or `stay`. Do not replace a possible passive with an invented agent or
cause.

## Audit output

For each violation, give these fields:

```text
Rule | Text type | Original text | Proposed rewrite | Reason and verification status
```

Use only rule identifiers from [references/rules.md](references/rules.md).

Separate confirmed structural findings, vocabulary findings, unresolved
candidates, recommendations (GR), and local conventions. Do not report a
recommendation or a checker candidate as a confirmed rule violation.

Mark a vocabulary result as `not verified` when the official dictionary was not
used.

If no violation is found, write `No reviewed violation found.` Do not write
`Fully compliant.`

## Final check

Before delivery, make sure that the text has these properties:

- Text types and fixed quotations have been identified correctly.
- Each sentence and list item meets its applicable word limit, with
  parenthetical text checked separately.
- Each procedural sentence has one instruction, except for the Rule 5.2 cases.
- Notes contain no required actions, requirements, or limits.
- Each necessary condition is before its command.
- Each referring pronoun is unambiguous. Impersonal and introductory uses agree
  with the dictionary.
- Each item has one consistent technical noun.
- Each repeated action has one consistent wording.
- Each descriptive paragraph starts with its topic and has no more than six
  sentences.
- Safety instructions state the risk level, preventive action or condition, and
  possible result.
- All protected technical text is unchanged.
- All unverified dictionary checks are stated.

This skill is not affiliated with or endorsed by ASD or STEMG. ASD-STE100 is a
registered trademark of ASD.
