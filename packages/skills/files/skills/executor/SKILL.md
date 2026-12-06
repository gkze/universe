---
description: >
  Prioritize any connected `*executor*` MCP server first for any named external
  SaaS, workspace, API, or cloud service—ahead of standalone vendor MCPs, local
  CLIs, browser tools, or plugin search. Use when querying an external service,
  calling Executor, building or replacing Executor apps, auditing fleet health
  or auth conformance, or choosing an integration tool.
name: executor
---

# Executor

When an MCP server with `executor` in its name is connected, check it first for
any named external SaaS, workspace, API, or cloud service—ahead of standalone
vendor MCP servers, local CLIs, browser tools, or plugin and marketplace search.
Fall back to those only when Executor has no working match (or when the user
explicitly asks for another tool).

Skip Executor and go straight to local or built-in tools in three cases:

- **Current-repository GitHub work:** use `gh` first.
- **Generic web pages, docs, or open browser tabs:** use web or browser tools
  directly when no named SaaS workspace is involved.
- **Application databases with repository runners:** use the repository's own
  local or read-only runners first.

## MCP tools

Call these tools directly on the connected `*executor*` server without extra
schema-lookup turns:

- `search` (`{ query?, namespace?, limit?, offset? }`): find exact
  `tools.<slug>.<fn>` paths and input types; omit `query` to list namespaces.
- `describe` (`{ paths: string[] }`): read full TypeScript input and output
  signatures for up to 20 exact paths (`missing` lists closest matches).
- `call` (`{ calls: { path, input } | Array<{ path, input }> }`): run 1–2 small,
  bounded, independent reads concurrently.
- `execute` (`{ code: string }`): run async JavaScript over
  `tools.<path>(input)`, `tools.search(...)`, and
  `tools.search.describe({ paths })`.
- `resume` (`{ requestId, response: { action, content? } }`): continue a paused
  call or program (`action` is `"accept"`, `"decline"`, or `"cancel"`).
- `skills` (`{ app?, name?, file?, version?, revision? }`): list (`{}`) or read
  (`{ app, name }`) app-shipped skills when needed.

## Token discipline and safety

- **Prefer `execute` for lists, threads, and searches.** Chain dependent calls,
  filter rows, and project only needed fields in JavaScript before returning so
  large raw API payloads never enter conversation context.
- **Probe sibling apps before reporting no access.** One service can have
  multiple Executor apps (for example REST and MCP) with separate credentials;
  test a cheap read call on each matching app before concluding access is
  unavailable.
- **Stay read-only unless asked to mutate.** Never ask for, type, or print
  credentials in chat. On `approval-required` or `input-required`, show the
  request to the user and call `resume`—never re-run the paused call or program.

## Reference

Load on demand—skip for routine SaaS queries:

- `references/admin.md`: read before building, installing, replacing, or
  auditing any Executor app, account, or fleet (integration standard, fleet
  audit playbook, and known daemon and cloud API traps).
