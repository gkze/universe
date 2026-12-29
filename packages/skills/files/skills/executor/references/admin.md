# Executor administration

Standing integration standard, fleet audit procedure, and operational traps for
every Executor instance (local daemon and hosted organizations).

Stay read-only by default during audits. Deletions destroy stored credentials
and OAuth grants irreversibly; require explicit approval for each destructive
batch. Credentials enter only through Executor's connect forms (or
password-manager autofill)—never through chat, source files, or logs.

## Integration standard

Deviations from rules 1, 2, 3, or 5 are allowed only under rule 7.

### 1. Catalog package or no-code import first

Start from an official Executor catalog package (`apps.install`) or, for a
remote MCP server using OAuth or no sign-in, a no-code MCP import
(`apps.importCustom`). Installing and connecting is the default: there is no
custom code to maintain and the integration tracks upstream automatically.

Move to rule 3 only when the catalog lacks the vendor, or the catalog package
lags the vendor's latest upstream definitions (a missing surface, operation, or
auth method, or a stale pinned spec). Compare against the vendor's current
upstream definitions, not merely against what one task happens to need.

### 2. OAuth first

When a vendor supports OAuth for the target surface, wire OAuth. Reuse
Executor's shared OAuth clients where they exist; fall back to user-managed
OAuth clients where Executor has none. A static API key or bearer token is the
fallback (rule 5), never the starting point.

Prove OAuth support with a live call on the actual surface being wired, not from
discovery metadata alone. A vendor's authorization server may issue valid tokens
that still lack quota or scope for a specific API surface; test the real
endpoint and record the result.

### 3. Expose every IDL surface the vendor offers

Expose every interface the vendor publishes—MCP, OpenAPI/REST, and GraphQL—from
the same app, as separate requirement slots and tool groups, whenever each adds
coverage. Do not drop a surface merely because it is harder to wire.

Omit a surface only when it is completely equivalent to one already exposed
(same operations, data, and permissions). Partial overlap is not equivalence:
keep the extra surface. Document in the app's `README.md` which surfaces exist
and why any was omitted.

### 4. Write or patch code only for a documented coverage gap

Forking a catalog package, hand-writing an app, or regenerating from an upstream
spec requires a documented gap: a missing vendor, an omitted operation, auth
that no-code import cannot express (for example API-key MCP or direct OpenAPI
import), or a private schema. Name the gap in source and in the commit.

When writing an app:

- Follow the catalog's style and use `liveOpenapiRouter` whenever a
  machine-readable OpenAPI spec exists; hand-write tools from docs only when no
  spec exists.
- Prefer the upstream package's own patch over a local one when it already
  solves the issue.
- Gate destructive mutations behind approvals (`withApprovals` on destructive
  hints or mutating verbs), matching catalog and no-code MCP import behavior.

### 5. Static credentials only when OAuth is unavailable

Use an API key or long-lived token only when the vendor has no OAuth for that
surface, or when OAuth was tested on a live call and failed for a reason static
credentials fix. State which case applied.

### 6. One app per vendor, not per surface

Give each vendor one app that carries its surfaces and account requirements.
Never leave a stock app and a custom app for the same vendor surface active side
by side. When replacing or consolidating an app, follow this strict order:

1. Scan skills and scoped MCP connections for references to the old namespace.
2. Install or deploy the replacement and link fresh catalog-native accounts.
3. Prove the replacement with a live call on each surface.
4. Update any scoped MCP connections to include the new app and drop dead ones.
5. Delete the duplicate app and orphaned accounts only after explicit approval.

### 7. Record deviations with evidence

Document any departure from rules 1, 2, 3, or 5 beside the code that takes it:
what was tried, what the service returned, when it was checked, and what would
allow removing the deviation. Undocumented deviations are drift and are flagged
as findings during audits.

### 8. Verify live before claiming completion

Deploy, then prove: provider health check passes, one real call on each exposed
surface returns real output, and stored state (including scoped MCP connection
membership where applicable) reads back cleanly. Report anything left unverified
and why.

## Fleet audit

Audit the whole Executor fleet, not a single server. Each server is a separate
daemon with its own token, org or local owner, and account set. Never assume two
servers share accounts, org scope, or health history.

### 1. Discover the fleet

Servers are configured across client configs rather than one central registry:

```sh
rg -n -A3 'mcp_servers\.executor' "${CODEX_HOME:-$HOME/.codex}/config.toml"
rg -n 'executor-' "${XDG_CONFIG_HOME:-$HOME/.config}/opencode/opencode.json" "${CLAUDE_CONFIG_DIR:-$HOME}/.claude.json"
```

Expect a mix of cloud endpoints (`https://mcp.executor.sh/mcp`, distinct per org
token) and a loopback daemon (`http://127.0.0.1:4312/mcp`, single local owner).
Resolve each server's scope first:

- **Cloud:** call `tools.executor.accounts.get` with `path.organization` set to
  the org ID or slug for any exposed account ID. `account.owner` is
  `organization:<id>`, and `account.provider.definition.name` names the
  provider. On `403 OrganizationForbidden`, try the server-name suffix as a slug
  (for example `executor-cloud-acme` → `acme`).
- **Local:** `tools.executor.accounts.get` returns owner `local` (or
  `executor-local`). No organization exists.

### 2. Collect evidence

| Need                       | Cloud path                                                        | Local path                                                                                     |
| :------------------------- | :---------------------------------------------------------------- | :--------------------------------------------------------------------------------------------- |
| Liveness                   | `tools.executor.health.get`                                       | none (`UnknownTool`)                                                                           |
| Full inventory             | `tools.executor.organization.inventory` `{path:{organization}}`   | `tools.executor.appManagement.list` + `tools.executor.accounts.list` `{query:{owner:"local"}}` |
| Account detail and sign-in | `tools.executor.accounts.get` `{path:{organization,account}}`     | `tools.executor.accounts.get` `{path:{account}}`, then `tools.executor.accounts.provider`      |
| Per-app links and checks   | `tools.executor.appAccounts.userList` `{path:{organization,app}}` | `tools.executor.appAccounts.userList` `{path:{app}}`                                           |
| Discovery failures         | `search` with a non-matching query; read `unavailableApps`        | same                                                                                           |

`organization.inventory` is the only complete cloud account map (there is no
cloud `accounts.list`) and can exceed 1 MB; filter it inside `execute` or parse
cached output with `jq`/`python3` instead of loading it raw into context. Treat
`unavailableApps` as a first-class health signal (`OAuthReconnectRequired`,
`AppProviderFailed`, `AppNotDeployed`, `AccountRequired`,
`AppEvaluationFailed`).

### 3. Classify connection state

Collapse per-account state to one cell per `(provider, label)` per server:

| Code      | Rule                                                                                         |
| :-------- | :------------------------------------------------------------------------------------------- |
| `ok`      | linked app's recorded check is `healthy`                                                     |
| `unv`     | `check_failed` saying the endpoint answers without credentials (inconclusive, not a failure) |
| `fail`    | `credentials_rejected`, `forbidden`, or `check_failed` with any other message                |
| `blocked` | app appears in `unavailableApps`, or account reports `signIn.state: reconnect`               |
| `on`      | account exists with no recorded check (often unlinked or local inventory omitting health)    |
| `-`       | no matching connection on this server                                                        |

`signIn.state` comes only from `accounts.get` (cloud) or `appAccounts.userList`
(local), never from inventory.

### 4. Matrix, patterns, and conformance

Build the matrix with rows keyed by `(provider name, account label)` and columns
per server; annotate `xN` for duplicates and keep account IDs in a side file.
Extract pattern counts across app slugs/names (kebab-case slugs, `<Vendor>
<Surface>` names), account label families and case collisions, dynamic
(`oauth*`) vs. static credential share, and orphans/duplicates.

Measure conformance against the **Integration standard** above, not against the
fleet's own habits—dominant fleet style governs only mechanical naming and
hygiene, never overriding OAuth-first or catalog-first rules.

Before proposing any account deletion, prove the account is unlinked at **both**
scopes: `organization.inventory` omits app-scope shared accounts. Verify via
`appAccounts.appList`, or treat `409 AccountLinkedToApp` from
`accounts.disconnect` as proof of a shared binding.

Gated actions requiring explicit owner approval: deleting accounts
(`tools.executor.accounts.disconnect`), renaming apps (changes slug, namespace,
and URLs), relabeling `Default` accounts, linking orphan accounts, and retiring
UI session-token integrations. Present any destructive plan as `server | account
id | provider | label | action | why`, get batch approval, apply, and re-run to
verify counts.

Write full artifacts to
`${XDG_STATE_HOME:-~/.local/state}/executor-fleet/<YYYY-MM-DD>/` (or a
caller-specified directory): `matrix.md`, `connections.csv`, and `findings.md`.
Keep summaries and failures in chat, large matrices in files, and state
explicitly what was not checked.

## Operational traps

- **In-place OAuth reconnect:** pass `body.account` (the existing account ID) to
  `appAccounts.userConnect` so consent rotates credentials in place without
  creating a duplicate `Default` account. Poll `accountConnections.get` and
  verify with `accounts.check`.
- **OAuth client selection:** in `client-required` mode, confirm the chosen
  OAuth client before consenting; missing
  `http://127.0.0.1:4312/api/oauth/callback` fails with `redirect_uri_mismatch`.
- **Health-check concurrency cap:** never fan out more than ~10 concurrent
  `accounts.check` calls against the local daemon; above 10, healthy accounts
  time out and overwrite stored health records. Re-check any non-definitive
  failure singly before reporting it.
- **Cloud delete tool name:** cloud deletes use
  `tools.executor.accounts.disconnect` (not `accounts.remove`). After deletion,
  `accounts.get` returns `403 OrganizationForbidden` for the vanished ID.
- **Local `listHealth` bug:** `tools.executor.accounts.listHealth` on the local
  daemon rejects both strings and arrays through MCP; probe per app with
  `appAccounts.userList` instead.
- **Local inventory omits health:** every local account reads `on` until probed;
  never report local accounts healthy from inventory alone.
- **Dual `appAccounts` lists:** `appAccounts.appList` reads app-scoped shared
  requirements; `appAccounts.userList` reads caller-scoped ones. Check both
  after renames or migrations.
- **Rename metadata lag:** `apps.rename` updates app name and slug but not the
  provider definition name cached in account metadata.
- **Scoped MCP connections:** a scoped connection (`?connection=<name>`) only
  exposes explicitly listed apps, and `PUT` updates fail
  (`ConnectionAccessInvalid`) if deleted apps remain in the list.
- **Secrets connect dialog:** Validate alone saves nothing—complete Validate →
  Continue → Name.
- **Empty `search`:** returns a paginated tool index, not the app list; use
  `organization.inventory` (cloud) or `appManagement.list` (local).
- **Case-sensitive labels:** labels are unvalidated and case-sensitive, so
  differing-case duplicates can coexist on the same server.
