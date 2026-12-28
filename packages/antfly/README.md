# Antfly

The [Antfly](https://github.com/antflydb/antfly) database: its version, and a
client written in [Blood](https://blood-lang.org) for typed tables, searches,
graph walks and SQL.
[`packages/autobrain`](../autobrain) is built on it.

## What it provides

[`mise.toml`](mise.toml) installs the server. It does not run one: a package that
needs a server starts it with its own data and login, as Autobrain does.

A stored struct derives `sql.Table` from Blood's own `sql` package, which gives
typed columns and rows. This package adds what `sql` has no notion of.

```blood
@derive(std.Json, sql.Table)
@sql.Table(name: "notes")
struct Note { id: str, author: str, @sql.Table(sql_type: "TSVECTOR") text: str }

impl antfly.Stored for Note {
    fn stored_as() -> antfly.Table { antfly.table_of<Note>([]) }
    fn row_key(row: Note) -> str { row.id.clone() }
}

antfly.ensure(Note.stored_as())?
antfly.put(notes)?
let q = antfly.matching("marmalade", Note.c().text, 10)
q.filters = [antfly.equals(Note.c().author, "Ann")]
for hit in antfly.search<Note, Note>(q)? { … }
```

| Module                             | Has                                                                                                                      |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| [`client.blood`](src/client.blood) | the `Api` service, which a test can replace, its HTTP layer, and `Error`, which keeps the reason                         |
| [`table.blood`](src/table.blood)   | `ensure` makes a table or adds columns to it; `put`, `delete` and `scan` go by key; `settled` waits for the search index |
| [`search.blood`](src/search.blood) | `search`, with filters made from columns                                                                                 |
| [`graph.blood`](src/graph.blood)   | `walk`, along the edges that a table declares                                                                            |
| [`sql.blood`](src/sql.blood)       | `run_sql`, up to 4,096 rows                                                                                              |
| [`access.blood`](src/access.blood) | `with_key`, for many requests in a row, and `reader_key`, a key that can only read                                       |
| [`server.blood`](src/server.blood) | the arguments of a server on this computer                                                                               |

What Antfly leaves out without saying so is an error here: a graph walk that was
cut off, rows it stored and will not index, and a schema it accepts and could not
read. A busy server is asked again up to four times, except where that could
repeat an effect.

To add a column to a table, add a field. It must be an `Option` with
`@std.Json(omit_empty: true)`, because rows already stored lack it, and a column
cannot change type; `ensure` refuses both mistakes.

Vectors are not here yet: nothing makes any
([roadmap](../../docs/roadmap.md)).

## Using it

A program provides `http.Client.Reactor(antfly.loopback())` and
`antfly.Api.Http(endpoint)`. Use that client rather than `http.ClientFetch`,
which opens a connection for every request
([why it matters](../../docs/gotchas.md#blood-and-antfly)).

[Temporary keys](src/access.blood) inherit the login's permissions and expire
after 24 hours. Provide `std.sys.Stdio` alongside the API for `with_key`.
Cleanup runs on success and failure. If the server gives an ambiguous
response to deletion, the client checks the key list once. It warns on
standard error if it cannot confirm removal. A process killed before cleanup
relies on expiration.

## Tests

`blood test -k antfly.` runs them. Those in
[`src/contract_tests.blood`](src/contract_tests.blood) check what this client
relies on Antfly to do, each against a real server with its own data on a free
port. Before moving to another Antfly version, change it both in
[`mise.toml`](mise.toml) and in the [repository's](../../mise.toml), which these
tests use, and run them. Other packages can start
such a server too, with `antfly.testing.with_server`.

### Use generated streaming operations

For event streams and newline-delimited JSON, use the generated `open_*`
methods and pass the opened response to
[`httpserialization.events` or `records`](../http-serialization/src/stream.blood).
Both close the body when the consumer stops reading.

Use `duplex_execute_read_document_remote`, `duplex_execute_extract_document_remote`
and `duplex_stream_transcription_audio` for bidirectional uploads. Give each
call a fresh [HTTP/2](https://www.rfc-editor.org/rfc/rfc9113) socket connected
with `http.H2Config.streaming()`, the operation's typed upload parameters and
an absolute deadline. Schedule [`Duplex.close`](../http-serialization/src/duplex.blood)
on exit. Poll for responses as you send frames within the available credit.
The two internal document operations require single-use exchanges. Never
buffer, replay, redirect or retry them. The caller supplies the application
frames.

### Test the generated client

To package the [standalone generated SDK](SDK.md) with its frozen offline
dependencies and compare it with clean references, use the [SDK command](src/Cli.ts).

From the workspace root, run the [generator](../openapi-blood) against the
[Antfly v0.3.12 specification](https://github.com/antflydb/antfly/blob/v0.3.12/openapi.yaml)
with the [generated client test](src/generated_tests.blood). It verifies
the specification digest before generating any code. Use a private
temporary directory and supply both paths to enable this test.

```sh
fixture=$(mktemp -d)
release=https://raw.githubusercontent.com/antflydb/antfly/v0.3.12
curl -fsSL "$release/openapi.yaml" -o "$fixture/openapi.yaml"
mise x --no-deps -- blood build openapiblood.main -o "$fixture/openapi-blood"
ANTFLY_OPENAPI_SPEC="$fixture/openapi.yaml" \
  ANTFLY_OPENAPI_BIN="$fixture/openapi-blood" \
  BLOOD_NO_VERDICT_CACHE=1 mise x --no-deps -- blood test antfly \
  -k "pinned OpenAPI client" --timeout 300 --show-output
```

To verify HTTPS, reuse the same fixture with [Bun](https://bun.sh/),
[OpenSSL](https://www.openssl.org/) and Antfly on PATH.
[Antfly v0.3.12 standalone](https://github.com/antflydb/antfly/blob/v0.3.12/zig/pkg/antfly/src/standalone/runtime.zig#L5471-L5472)
rejects built-in TLS. The [TLS test](src/tls_tests.blood) starts a disposable
loopback proxy that forwards only the status request to a fresh local
server over HTTP. OpenSSL creates one-day test identities. The proxy removes
their key files before the SDK runs. Blood uses test-scoped trust roots
without modifying the system trust store. The generated client must reject
an unknown issuer and a mismatched IP address, then return a typed 200
response from the trusted endpoint with authentication enabled.

```sh
ANTFLY_TLS_TEST=1 BLOOD_NO_VERDICT_CACHE=1 \
  ANTFLY_OPENAPI_SPEC="$fixture/openapi.yaml" \
  ANTFLY_OPENAPI_BIN="$fixture/openapi-blood" \
  mise x --no-deps -- blood test antfly -k "generated Antfly TLS" \
  --timeout 180 --show-output
```

To use the entire API directly, reuse the inputs above and generate a
standalone client. This needs no handwritten operations or model definitions.
The higher-level [client](src/client.blood) remains separate.

```sh
"$fixture/openapi-blood" "$fixture/openapi.yaml" antfly "$fixture/client" \
  --workspace packages/http-serialization
(cd "$fixture/client" && blood pkg lock && blood check antfly)
```

The test creates an isolated workspace with the
[HTTP serialization library](../http-serialization). Its offline dependency
resolution requires Blood's HTTP, YAML and regex packages to be cached.
The [OpenAPI reader](../openapi) supplies the operation model to a separate
test generator. For each of 372 operations it exercises the raw and typed
builders across 397 request scenarios. It checks the method, URL, parameter
placement, credentials, media, JSON values and raw body bytes. The 2,274
response entries yield 2,289 status and media scenarios. The test checks
the response variant, repeated headers and original bytes for each one.

The [union checks](../openapi/src/acceptance_tests.blood) separate 59
pairwise disjoint unions from 12 with overlapping branches. Five `anyOf`
schemas admit a value with several valid interpretations. The SDK preserves
those examples as `Overlap`. Use `matches(1)` for the first alternative
and the generated `as_*` methods to read each matching view. Seven `oneOf`
decoders require exactly one valid branch. The [collision tests](src/union_tests.blood)
check rejection and preserve the original HTTP response in `Unexpected`.
No union in this release needs a raw fallback. Run the independent checks
on the same input.

```sh
ANTFLY_VALIDATION_SUITE="$fixture/openapi.yaml" BLOOD_NO_VERDICT_CACHE=1 \
  mise x --no-deps -- blood test packages/openapi/src schematypes \
  -k published --show-output
```

The [differential tests](../schema-types/src/plan_tests.blood) compare the
ordered matches of all twelve precompiled validators against the native
schema evaluator. To time the [decoder workloads](src/validator_bench_tests.blood),
reuse the release inputs above. This benchmark needs no server.

```sh
ANTFLY_VALIDATOR_BENCH=1 BLOOD_NO_VERDICT_CACHE=1 \
  ANTFLY_OPENAPI_SPEC="$fixture/openapi.yaml" \
  ANTFLY_OPENAPI_BIN="$fixture/openapi-blood" \
  mise x --no-deps -- blood test antfly -k "benchmark generated union" \
  --timeout 600 --show-output
```

Each tab-separated `BENCH` row reports the workload, median nanoseconds
per operation, batch size and round count. Nine measured batches follow
warmup. Timings include input decoding and a check of the result. The
`decode_and_views` rows also time projections. Build and network time
are excluded. Compare the same workloads on the same idle machine.

The suite checks 2,524 model entries across 5,815 examples, including
populated optional fields, enum values and union alternatives. The oracle
checks rejection for invalid union examples and round trips for the rest.
It preserves number spelling and array order
while allowing object keys to move. Use the raw response for byte identity.
The suite builds JSON examples from properties and schema
types. They exercise codecs and may fall outside constraints such as minimum
lengths or numeric ranges. Additional tests cover unknown fields, malformed
input, event cancellation and newline-delimited JSON in one-byte chunks.
An HTTP/2 loopback peer checks the three duplex routes and headers and
sends data before the final upload frame. It tests the transport without
implementing Antfly's internal document protocol. Within that suite only
the Memory Spaces test sends requests to an Antfly server. Update the
digest and coverage expectations when upgrading Antfly.

### Run the live operation sweep

For the two internal document routes, run the separate
[duplex test](src/afdx_tests.blood) against a disposable Antfly inference
server bound to IPv4 loopback with the synthetic `iris` extractor installed.
Use the same specification, generator and sandbox as below. Set
`ANTFLY_TEST_URL` to the server origin and `ANTFLY_TEST_LEASE` to a Unix
timestamp in milliseconds at least two minutes ahead. Select
`-k "generated document exchanges"` and disable verdict caching.
The test acts as the storage owner and checks HTTP and AFDX status,
the completed job and byte equality with its persisted result.
The ordinary sweep sends negative probes for these two routes.

For the [native checkpoint test](src/kv_tests.blood), use the same
loopback setup with a CUDA inference server running a compatible Gemma 4
model. Leave `ANTFLY_TEST_LEASE` unset and set `ANTFLY_KV_REQUEST` to the
absolute path of a synthetic, non-streaming generation request in JSON.
Select `-k "native KV checkpoints"` and allow a 3800-second test timeout.
The test validates the F16 checkpoint envelope, size and checksum, sends
the saved bytes back with the same request, and requires a nonempty
answer. A successful round trip can leave the cache unchanged when
compaction would save too little space.

After the setup above, run the [live test](src/live_tests.blood) on an
isolated macOS worker. Use a fresh report path. Keep outbound access
restricted to loopback for the test and all its child processes.

```sh
ANTFLY_OPENAPI_SPEC="$fixture/openapi.yaml" \
  ANTFLY_OPENAPI_BIN="$fixture/openapi-blood" \
  ANTFLY_LIVE_REPORT="$fixture/attempts.tsv" \
  ANTFLY_DIAGNOSTIC_204=1 \
  BLOOD_NO_VERDICT_CACHE=1 mise x --no-deps -- /usr/bin/sandbox-exec \
  -p '(version 1)(allow default)(deny network-outbound)
      (allow network-outbound (remote ip "localhost:*"))' \
  blood test antfly -k "all pinned operations" --timeout 470 --show-output
```

The [launcher](src/testing_tests.blood) starts a disposable standalone
server with synthetic credentials, public inference routes and a temporary
filesystem connection. The [database](src/live_database_tests.blood),
[service](src/live_service_tests.blood) and
[memory](src/live_memory_tests.blood) cases pass resources between calls.
Job fixtures cover admission and cancellation. A successful resume or
advance response can still describe a cancelled job. The local storage
engine keeps lake artifacts inside the disposable server directory.
The [local cases](src/live_local_tests.blood) store and delete a disposable
secret, exercise two metadata-only extension versions and read an inline
PDF. Operations without fixtures get minimal probes. Guarded provider
and installation routes use invalid credentials unless a corresponding
local fixture is present.

Set `ANTFLY_ERROR_PROBES=1` to omit the local cases, extension store and
optional models. This reproduces the original negative requests, including
cancelled document results. Use another fresh report path on each run.

For local inference, point `ANTFLY_TEST_MODELS` at a disposable directory
containing the synthetic models referenced by the local cases. Never use
a production model directory. The tests exercise transport and codecs,
not inference quality. Dictation uses transcript cleanup without audio.
The research fixture requires a completed report from the synthetic model.
An HTTP 200 alone does not establish completion.
The synthetic transcription fixture uses silence. The upload stream must
open and finish. The persistent session stream closes after the first
complete event. Its schema describes individual messages. The local
authorization fixture starts and inspects a pending attempt only. It
never follows a sign-in URL or connects an account.
The sandbox still applies. The error probe mode takes precedence.

The test requires an HTTP response for every operation and checks that
the generated decoder preserves the original response. Group the TSV by
operation ID to distinguish setup calls from coverage. Check 2xx status,
`decoded` and `validation` independently. A declared error can decode
successfully. For NDJSON and server-sent events the test parses the
records and checks the declared stream or message schema. The
retrieval fixture requires at least one complete event. For a mismatch, the
`keyword` column gives the first failing schema location when available.
An `unexpected-body` means the status declares no content. An error event
or failed batch items can indicate failure even on HTTP 200.

Omit `ANTFLY_DIAGNOSTIC_204` for the strict client run. This writes the
report before failing if any operation received no response. The opt-in
diagnostic above uses a dedicated connection for operations declaring
204 to avoid replaying mutations. It records `204-zero` for an empty 204 with
`Content-Length: 0`. Blood's standard client rejects that framing. The
diagnostic parser preserves the header and checks for an empty body
through EOF. This exception applies only to the live test.

### Opt in to external account and speech tests

The [external tests](src/external_tests.blood) run only when you select
one mode explicitly. Use the generator and specification from
[the generated client setup](#test-the-generated-client). These tests
need access to external services. Keep them out of automated sweeps.

**Disposable account.** On your own Mac, use an isolated browser profile
and a disposable [ChatGPT](https://chatgpt.com/) account with no existing
grants. This command opens the default browser. Complete consent there
within seven minutes.

```sh
ANTFLY_OPENAPI_SPEC="$fixture/openapi.yaml" \
  ANTFLY_OPENAPI_BIN="$fixture/openapi-blood" \
  ANTFLY_EXTERNAL_TEST=connect-and-disconnect-disposable-account \
  BLOOD_NO_VERDICT_CACHE=1 mise x --no-deps -- \
  blood test antfly -k "external Antfly operations" --timeout 720
```

The test starts a fresh loopback server, requires an empty account list
and initiates its own authorization attempt. It lists models and disconnects
only the connection returned by that attempt. It requires confirmation of
remote revocation. If the run fails or is interrupted after consent, check
the disposable account and remove any remaining authorization.

**Paid speech sample.** Start your own disposable standalone server on
IPv4 loopback with fresh storage, authentication enabled and the
[test login](src/testing_tests.blood). Enable `public_inference.enabled`
and configure `text_to_speech.voice` for a provider that supports MP3.
Supply credentials to the server alone through
[Infisical](https://infisical.com/) with `infisical run`. Leave them out
of the test environment. Replace the port below with the server's port.

```sh
ANTFLY_OPENAPI_SPEC="$fixture/openapi.yaml" \
  ANTFLY_OPENAPI_BIN="$fixture/openapi-blood" \
  ANTFLY_SPEECH_URL=http://127.0.0.1:8090 \
  ANTFLY_EXTERNAL_TEST=synthesize-one-paid-sample \
  BLOOD_NO_VERDICT_CACHE=1 mise x --no-deps -- \
  blood test antfly -k "external Antfly operations" --timeout 240
```

This sends the text `Test.` once to `synthesizers/voice` and checks the
response type and MP3 header. Stop the disposable server after the test.
