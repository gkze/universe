# skills

Reusable [Agent Skills](https://agentskills.io) and shared engineering
standards.

## What it provides

- **Skills:** [`asd-ste100`](files/skills/asd-ste100/SKILL.md),
  [`audit-system`](files/skills/audit-system/SKILL.md),
  [`engineering-discipline`](files/skills/engineering-discipline/SKILL.md),
  [`executor`](files/skills/executor/SKILL.md),
  [`org-dir`](files/skills/org-dir/SKILL.md),
  [`refine`](files/skills/refine/SKILL.md),
  [`reorient`](files/skills/reorient/SKILL.md),
  [`review`](files/skills/review/SKILL.md), and
  [`ship`](files/skills/ship/SKILL.md). Each holds a lean `SKILL.md`
  with optional on-demand `references/` documents.
- **Supporting scripts & shared links:** `[dotfiles]` links
  [`scripts/org-dir.ts`](scripts/org-dir.ts) to `~/.local/bin/org-dir` (the deterministic directory
  guard/plan/verify CLI), [`scripts/ste-check-structure.ts`](scripts/ste-check-structure.ts) to
  `~/.local/bin/ste-check-structure` (the [ASD-STE100](https://www.asd-ste100.org/) structural checker), and
  [`files/skills/engineering-discipline/references/engineering-discipline.md`](files/skills/engineering-discipline/references/engineering-discipline.md)
  to `~/.agents/instructions/ENGINEERING_DISCIPLINE.md` so tools reading that
  path share one source of truth. The scripts depend only on the
  [Node.js](https://nodejs.org) standard library and TypeScript (zero npm
  dependencies) so each skill remains an independently deployable unit.
- **XDG allowlist:** Declares `home_allow_skills = ".agents"` for
  [`packages/xdg`](../xdg) because Agent Skills harnesses read `~/.agents`
  directly with no
  [XDG](https://specifications.freedesktop.org/basedir-spec/latest/) override.

## How it fits in

`packages/skills` is person-neutral and cross-platform (`macos`, `linux`).
Compose it on a device by symlinking it into
`apps/device-<name>/mise-config/conf.d/skills` and applying dotfiles with
`mise bootstrap` (or `mise dot apply`).

The `skills` CLI itself is not yet managed by mise (manual exception:
`bun add -g skills`), so linking skills into `~/.agents/skills/` and each
installed agent harness is currently a manual step:

```sh
skills add <universe>/packages/skills -g -a <agent> -s '*' -y
```

Pass one `-a <agent>` flag per installed harness (for example `claude-code`,
`codex`, `cursor`, `antigravity`).
