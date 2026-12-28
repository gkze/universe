# Autobrain

Search over your past [Claude Code](https://claude.com/product/claude-code) and
[Codex](https://openai.com/codex/) sessions, and the [Git](https://git-scm.com)
commits made around them, written in
[Blood](https://blood-lang.org). They are kept in an archive of plain files and
indexed in a local [Antfly](https://github.com/antflydb/antfly) server.

## What it provides

- **The `autobrain` command** ([`src/main.blood`](src/main.blood)):

  ```text
  autobrain index                    index new and changed sessions and commits
  autobrain search [-n 10] WORDS     what was said (-k session or commit,
                                     -f claude, codex or git, -b who said it,
                                     -p directory or owner/name, -s since)
  autobrain show ITEM                a session's conversation, or a commit's
                                     message
  autobrain related FILE|ITEM        items that changed a file, or that share
                                     changed files with an item, and its parent
                                     and children (-k one kind)
  autobrain mcp                      answers an agent's questions over MCP
  autobrain sql "SELECT …"           one SQL statement, up to 4,096 rows
  autobrain agent-key                a new read-only API key for Antfly itself
  autobrain serve                    the server (the LaunchAgent runs it)
  ```

- **The tools it needs** ([`mise.toml`](mise.toml)): the Blood compiler,
  Antfly and [gitleaks](https://github.com/gitleaks/gitleaks).

- **A LaunchAgent** that runs Antfly on `127.0.0.1:8791`.

- **`$XDG_DATA_HOME/autobrain`**, readable by your account alone: the archive in
  `archive/`, which is the only copy of what agents have since deleted, and
  Antfly's data in `antfly/`, which can be made again.

## The parts

`autobrain index` moves items through four parts. Each is a Blood service, so the
code between them knows what a part promises and not how it does it:

```text
sources ──> secret scanner ──> archive ──> index
```

| Part                                | Promises                                            | Here                                                                |
| ----------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------- |
| [`Source`](src/source.blood)        | lists items with their revisions, and reads some    | [agents' transcripts](src/sessions.blood), [Git](src/commits.blood) |
| [`SecretScanner`](src/redact.blood) | finds the secrets in a text                         | gitleaks                                                            |
| [`Archive`](src/archive.blood)      | keeps every item for good, and gives it back        | a compressed file per item                                          |
| [`Index`](src/index.blood)          | stores items, searches them and follows their links | [Antfly](src/antfly_index.blood)                                    |

[`src/sync.blood`](src/sync.blood) holds the rules between them. The index is
filled from the archive alone, so it can be deleted, or replaced by another, and
the next `autobrain index` fills it again. `show` reads the archive. `sql` and
`agent-key` are about Antfly itself and would go with it.

The CLI and [MCP](../mcp) share the three read operations in
[`src/agent.blood`](src/agent.blood). The CLI prints snippets for search and
streams the whole item for `show`. Agents get matching passages and can page
through an item. Keep administrative commands out of the agent's tool list.

To add a source, write a layer that provides `Source` and returns the `Item` in
[`src/item.blood`](src/item.blood), and name it in `index` in
[`src/main.blood`](src/main.blood).

An archived item is `archive/items/<2 digits>/<SHA-256 of its ID>.jsonl.zst`,
two lines of JSON that any [zstd](https://facebook.github.io/zstd/) tool can
read. The first line holds the listing and the second holds the full item.
Listing checks the path against the ID. Reading the item also checks that its
metadata matches the first line. If either check fails, restore the affected
file from your archive backup. The index cannot reconstruct it.

After scanning a batch, the collector writes up to four distinct items at a
time. Each write remains durable. The collector waits for the batch to finish,
records successful writes in source order and reports the first error in that
order. A retry skips the saved revisions, including those after a failed item.

## The model

Everything indexed is an **item**, whatever its source: it has a stable ID, a
kind, a title, times, and where its original is. Its words are **texts**, in
order, each with who said it. **Links** say what it belongs to and which files it
changed. What only one kind has, such as a session's tool calls, goes in a table
of its own.

| Table        | One row per                                                    | Graph edges                        |
| ------------ | -------------------------------------------------------------- | ---------------------------------- |
| `items`      | session or commit                                              | `part_of` an item, `changed` files |
| `texts`      | up to 2,000 bytes of a text, [cut at its own breaks](../chunk) |                                    |
| `tool_calls` | tool call of a session                                         |                                    |

[`src/schema.blood`](src/schema.blood) declares each as a struct, the one place
its columns are listed ([how](#how-it-talks-to-antfly)). The
[decision](../../docs/decisions.md#autobrain-one-model-for-every-source-2026-12-22)
shows how other kinds of data would fit.

Every table has a `project`, the directory an item came from, and a `repo`, which
is the same for every worktree of a repository: its origin's `owner/name`, or the
main checkout's directory when it has no origin. In `items`, `parent` is the
session that started a subagent, or empty.

- **Sessions.** Of a tool call only the tool's name, the file and whether it
  edited it are stored, never its input or output. Text an app puts before a
  person's words is dropped when [`src/transcript.blood`](src/transcript.blood)
  knows its tag. A session stays after its agent deletes the transcript.
- **Commits.** From each main checkout identified from a session, the
  checked-out branch's commits since the first session there, except merges.
  Everyone's commits count, with the author's name and no address. Nothing is
  fetched. A commit stays after a rebase replaces it.

A file in a worktree that Claude Code made is linked as the same file in the main
checkout.

Forked sessions repeat their parent's messages, so `search` shows each message
once and says how many other items have it. `related` counts only edits made with
an agent's own tools, not those made by a shell command. Commit messages are short
and rank high for general words: `-k session` leaves them out.

## Secrets

Autobrain scans messages, titles, message and commit authors, changed paths and
tool paths with gitleaks before writing. The archive and index accept only a
`Clean` item, which nothing but [`src/redact.blood`](src/redact.blood) can make, so
storing what was not scanned does not compile. What it finds is
replaced with `[redacted <rule>]`. Overlapping occurrences share one marker,
including repeated matches of the same value. Project and origin paths and
repository identifiers remain identifying metadata. The next indexing run
rescans available originals and rebuilds passages. Deleted originals and
shorter copies cannot replace the archived text. Where gitleaks had to decode
a secret, the lines that encode it go. Autobrain also looks for whole private
keys itself, because
[gitleaks can miss one](../../docs/gotchas.md#blood-and-antfly) after a mention of
a key's header. A failed scan or a finding mapped only to blank lines stops
collection before that batch is stored. Scanner diagnostics omit the raw input.
It knows the shapes of common credentials, so a password written in plain words
can still get through, as can a secret where gitleaks splits a very long message
that has no blank lines. Treat the archive and the index as private.

The server requires a login. `AUTOBRAIN_PASSWORD_COMMAND`, from a user app, is a
command that prints the admin password; it is split at spaces and run without a
shell. Give agents [`autobrain mcp`](#for-agents) or a key from `autobrain agent-key`
instead, which can read and nothing else.

## How indexing stays correct

Every item has a revision that changes with its original: for a session, the
transcript's size and modification time. A run copies what differs in two steps,
from the sources to the archive and from the archive to the index, so a run that
stops anywhere is finished by the next. The first step needs neither the server
nor its password. One lock keeps two runs from overlapping.

- **The archive** replaces an item's file whole, or not at all. An original with
  fewer texts than are archived does not replace them, and the run says how many
  there were: a transcript can be cut, or its longest copy deleted. A file it
  cannot read stops the run rather than being skipped.
- **In Antfly**, an item's row in `items` is marked pending before replacing
  any passages or tool calls. Rows have stable keys, so repeating the writes
  replaces them. After deleting obsolete rows, the index commits the revision
  in `items`. An interrupted update is retried even if the original reverts
  to the previous revision. Readers may see partial results until repair.

When what is stored changes, raise one number, and the next run redoes that step:
`FORMAT` in [`src/transcript.blood`](src/transcript.blood) or `COMMIT_FORMAT` in
[`src/commits.blood`](src/commits.blood) for what is read from the originals that
are still there, which can change archived texts but drop none, or `LAYOUT` in
[`src/antfly_index.blood`](src/antfly_index.blood) for the index's rows. A field
added to `Item` must be an `Option`, since what is archived already lacks it.

## How it talks to Antfly

[`src/schema.blood`](src/schema.blood) declares the tables, and
[`packages/antfly`](../antfly) does the rest, including
[how to add a column](../antfly/README.md#what-it-provides). After one is added,
`autobrain index` waits while Antfly rebuilds its search index.

## First run

After `mise bootstrap` has installed the command and the LaunchAgent, and with
`AUTOBRAIN_PASSWORD_COMMAND` set in the user app's `environment.d` file, run
`autobrain index`, then `autobrain search`. The server takes its admin password
from the command on its first start and keeps it.

## For agents

`autobrain mcp` is an [MCP](https://modelcontextprotocol.io) server with three
tools: `search`, `show` and `related`. An agent gets whole passages, and long
sessions a part at a time. It can only read. To add it to Claude Code, and to
Codex:

```sh
claude mcp add --scope user autobrain -- autobrain mcp
```

```sh
codex mcp add autobrain -- autobrain mcp
```

The app that starts it must have `AUTOBRAIN_PASSWORD_COMMAND` in its environment.
[`src/agent.blood`](src/agent.blood) declares the tools, on
[`packages/mcp`](../mcp).

Antfly has an MCP server too, which knows only tables and SQL. It takes a key,
which this command shows to other programs of yours while it runs, and which Claude
Code then keeps in its configuration file. The key can only read, but it can read
every conversation and does not expire, so prefer `autobrain mcp` unless an agent
needs SQL:

```sh
claude mcp add --scope user --transport http autobrain-sql \
  http://127.0.0.1:8791/mcp/v1 \
  --header "Authorization: Bearer $(autobrain agent-key)"
```

## How it fits in

This package is Blood rather than [Effect](https://effect.website) TypeScript by
[decision](../../docs/decisions.md#session-search-antfly-and-a-blood-program-2026-12-22).
It is a member of the repository's [Blood workspace](../../workspace.blood),
which holds the permissions of indirect dependencies and shares one
[lockfile](../../package.lock), with the libraries it is built on:
[`antfly`](../antfly), [`chunk`](../chunk) and
[`mcp`](../mcp).

`blood test` runs the tests here. Those in
[`src/autobrain_tests.blood`](src/autobrain_tests.blood) need nothing else. Those in
[`src/contract_tests.blood`](src/contract_tests.blood) run the whole of it with a
real Antfly server, on a free port and with its own data, and real repositories.
