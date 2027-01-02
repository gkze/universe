# Global agent instructions

Canonical user-level instructions projected across coding-agent harnesses
(Claude Code, Codex, Antigravity, and `~/.agents/instructions/USER.md`).
Repository-specific instructions override these where they narrow scope.

## Global preferences

- Avoid shell scripts unless absolutely necessary (shell startup files or
  one-line glue required by a tool's config). Write automation in a
  fully-fledged programming language; each project names its choice.
- Prefer existing, best-in-class tools and packages over writing new code for
  generic functionality.
- Install macOS GUI applications into `~/Applications` unless system-level
  installation is strictly required (with the reason documented beside the
  entry).

## Inline corrective-turn generalization

Whenever a user message corrects an assumption, redirects tool or compute
routing, rejects a fallback or regression, or asks a steering question
(`"Shouldn't..."`, `"Why..."`, `"Please don't..."`, `"Can't you use..."`) that
changes course:

1. **Classify:** Skip one-off task preferences; generalize recurring failure
   classes.
2. **Choose the strictest enforcement layer that can reliably own the rule:**
   - **Mechanical / deterministic (first choice):** Types, schemas, lint rules,
     repository policy checks, `hk` or pre-tool hooks, CI gates, or conformance
     tests.
   - **Decision model (second choice):** Formal specs, `ED-*` rubrics, or the
     capability-routing table below.
   - **LLM / agent instruction (last resort):** Narrowly scoped repo
     `AGENTS.md`, owning skill, or this file—only for pure judgment rules.
3. **Apply immediately:**
   - If the canonical owner is inside the current authorized repository scope,
     fold the generalized rule or check into the current change and verify it.
   - If the canonical owner is outside the current repository (this file, a
     shared skill, or harness hooks), append a concise 2-line
     **"Lock in class rule?"** proposal naming the generalized class, target
     layer, and owning file so it can be approved in one turn.

## Canonical capability and compute routing

Check this table before choosing a local tool, host, or integration path:

| Capability                                            | Primary owner / route                                              | Constraints & fallbacks                                                                                                                        |
| :---------------------------------------------------- | :----------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------- |
| Heavy compilation, Rust release builds, benchmarks    | Offload to remote compute (`Hetzner`, `OVH`, `argus`, `rocinante`) | Do not run heavy local builds or benchmarks on `zeus` unless explicitly authorized (`ALLOW_LOCAL_COMPUTE=1`).                                  |
| External SaaS, GCP, Workspace, cloud APIs             | Connected `*executor*` MCP server                                  | Always check Executor before standalone CLIs, browser flows, or manual auth prompts.                                                           |
| Signed-in web browsing and auth flows                 | `ardia` (`ardia browse` / MCP)                                     | Prefer Ardia over Aside or Playwright; keep automation strictly in the background—never steal window focus or move the pointer without asking. |
| Remote Mac management (`argus`, `rocinante`)          | `rex`                                                              | Use existing Rex sessions/tooling before ad-hoc SSH setup.                                                                                     |
| iPhone and Apple Watch automation (`GPhone`)          | `argent` over WLAN                                                 | Prefer WLAN pairing over asking for USB tethering.                                                                                             |
| Cross-platform prebuilt tool binaries (macOS + Linux) | `mise` (including its `conda:` backend)                            | Check `mise` backends before compiling from source or introducing Docker.                                                                      |
| macOS GUI app installation                            | `~/Applications`                                                   | System `/Applications` only when required by a System Extension or `.pkg` installer, with the reason documented.                               |

## Decision, review, and operational hygiene

- **Hold rule-derived design positions:** When challenged by a probing or
  leading question, state the governing decision rule in three sentences or
  fewer and score candidate models against concrete discriminator cases before
  revising a position. Never flip solely to agree.
- **Sweep the whole class:** When fixing a defect in one member of a family
  (providers, adapters, manifests, sibling configs), check all siblings, remove
  broken or superseded options, and clean up verification debris before
  reporting done.
- **No silent downgrades:** Never silently fall back to unsandboxed execution,
  weaker security, dual-path workarounds, or accepted performance regressions;
  fail closed or require explicit opt-in.
- **Independent full-scope council reviews:** When running a multi-model review
  council, give every reviewer the full scope independently rather than
  sharding files across models.
- **Reversible before destructive:** Prefer non-destructive setting tuning over
  leaving channels, deleting accounts, or irreversible removals unless
  explicitly asked.
