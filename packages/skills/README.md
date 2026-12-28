# skills

Reusable [Agent Skills](https://agentskills.io) and shared engineering
standards.

## What it provides

- **Skills:** [`asd-ste100`](files/skills/asd-ste100/SKILL.md),
  [`audit-system`](files/skills/audit-system/SKILL.md),
  [`commit-push`](files/skills/commit-push/SKILL.md),
  [`engineering-discipline`](files/skills/engineering-discipline/SKILL.md),
  [`executor`](files/skills/executor/SKILL.md),
  [`org-dir`](files/skills/org-dir/SKILL.md),
  [`refine`](files/skills/refine/SKILL.md), and
  [`reorient`](files/skills/reorient/SKILL.md). Each holds a lean `SKILL.md`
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

[mise](https://mise.jdx.dev) links each file in [`files/skills`](files/skills)
into `~/.agents/skills/` through [`symlink-each`](mise.toml). Edits show up
immediately. Preview additions with `mise dot diff` and link them with
`mise dot apply`. After removing files, check `mise dot status` for orphaned
links. Review all affected groups before using `mise dot apply --prune`.

Harnesses that read only their own directory need a link there for each
skill pointing to `~/.agents/skills/<name>`. When replacing a manual install,
check for conflicting copies and stale harness links to retired skills.

User apps own remote deployment of the committed [skills catalog](files/skills).
