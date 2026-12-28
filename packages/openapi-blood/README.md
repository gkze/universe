# Generate a Blood client

Turn a bundled [OpenAPI](https://spec.openapis.org/oas/v3.1.1.html) document
into a [Blood](https://blood-lang.org) client. The [compiler](src/main.blood)
reads a local file and emits source without accessing the network.

## Build a runnable generator

From the [workspace](../../workspace.blood) on macOS, use the
[build command](src/Cli.ts) with a fresh output directory.

```sh
blood pkg fetch --frozen
universe openapi-blood build -o "$work/generator"
universe openapi-blood verify
```

The [builder](src/Generator.ts) compiles a fresh
[projected workspace](src/Inputs.ts) and checks the executable bytes and
permissions in `bin/openapi-blood`. Blood verifies the exact reachable
[dependency pins](../../package.lock) offline. The [verification command](src/Verify.ts)
requires two independent projected builds to produce identical executable
bytes and behavior. It separately compares generated code, inventory and
stale-output diagnostics with a full workspace build. The full workspace
can embed different package identities, so the report records any byte
difference separately. Cross-host reproducibility remains open.

## Generate and verify

From the [workspace](../../workspace.blood), choose a fresh output directory
and a simple lowercase namespace. With a local contract named `api.yaml`,
generate a standalone workspace and compare its source against a second generation.

```sh
build=$(mktemp -d)
blood build openapiblood.main -o "$build/openapi-blood"
"$build/openapi-blood" api.yaml sdk "$build/client" --workspace packages/http-serialization
"$build/openapi-blood" api.yaml sdk "$build/client/sdk/src/client.blood" --check
(cd "$build/client" && blood pkg lock && blood check sdk)
```

The [workspace writer](src/bundle.blood) creates a fresh directory with the
generated package, [HTTP runtime](../http-serialization) sources, capability
grants, input digest (`spec.sha256`) and `inventory.json`. For clients with
branch validators, keep [JSON Schema](../json-schema) and
[JSON Pointer](../json-pointer) beside the HTTP runtime. The writer copies
their production sources into the workspace. Consumers need
neither the generator nor the original contract to compile this client.
Use a new directory for each generation. The check compares client source
only. Compare the input digest separately to detect documentation changes.

For an existing workspace, generate just the package and inventory.

```sh
"$build/openapi-blood" api.yaml sdk ./sdk --package
"$build/openapi-blood" api.yaml sdk ./sdk/src/client.blood --check
"$build/openapi-blood" api.yaml sdk ./inventory.json --inventory
```

Register the resulting package alongside [HTTP serialization](../http-serialization) in a workspace
with the HTTP grants shown in the [integration test](../antfly/src/generated_tests.blood).
If the generated manifest includes `jsonschema`, register both schema
runtime packages in that workspace too.
Run `blood pkg lock` and `blood check` there. To refresh just the client file,
omit `--check` in the source comparison command. This overwrites the destination.
Use separate paths for the input and output.

For in-memory use, pass the result of [`openapi.parse`](../openapi) and the
namespace to `openapiblood.generate`. The `--inventory` file mirrors
`Output.inventory()`. Each operation has its original ID, method, route,
function suffix and type prefix. The `models` map links schema pointers to
[generated types](../schema-types). The `disjoint` list identifies typed
unions whose alternatives cannot overlap. Their decoders reject unmatched
values. The `validated` list records `oneOf` decoders that require exactly
one matching branch. The `overlapping` list records `anyOf` decoders with
typed views of multiple matches. Inspect `precompiled` to see which
validators reuse a constant table and `runtime_validators` to find any
that compile a bundled schema during decoding. Both run offline and
require no initialization by the caller. The `fallback` list identifies
typed unions that can retain an unresolved payload. The `dynamic` list
counts whole raw wrappers. These
lists exclude open record members, arbitrary map values and binary data.
[Blood source](../blood-source) handles identifier and literal rendering.

## Call an operation

Construct `ApiGenClient` with the server base URL and one supported credential.
Set `timeout` and `max_response_bytes` on the client to override transport
defaults. Use `open_*` to consume large bodies incrementally.
For each operation the compiler emits the following interfaces.

- [`prepare_*`](src/request.blood) builds a request from a typed input record.
  An omitted body differs from a present nullable value. String parameters
  with a declared enumeration use a generated enum with a wire conversion.
- `open_*` exposes incremental reads for operations with declared response
  content. Inspect the status and headers,
  then transfer ownership to the [event or record reader](../http-serialization/src/stream.blood)
  or close the body yourself.
- `duplex_*` accepts a typed upload record, a fresh streaming HTTP/2 socket
  and an absolute deadline for POST operations accepting octet streams.
  Use the [duplex transport](../http-serialization/src/duplex.blood) for
  single-use or interactive exchanges. The caller supplies framing and
  closes the returned stream. The `call_*` and `open_*` paths buffer uploads.
- [`raw_*`](src/request.blood) takes a parameters record and a body. Choose
  `.Bytes` with the original media type to preserve exact request bytes.
  This bypasses typed body construction, including required-body checks.
- [`call_*` and `decode_*`](src/response.blood) buffer the response and select
  a variant by status and media type. Specific profiles take priority over
  broader media ranges. A response without declared content
  must have an empty body. Extra bytes select `.Unexpected` and remain
  available for diagnosis. Call `response.raw()` on any variant
  to recover the original buffered response, including ordered headers and
  bytes. Typed variants also expose `.body`, `.headers`, `.status` and `.raw`.
  The raw payload preserves whitespace and spelling across decoding. This
  retains a copy of the payload in memory alongside its decoded value.

Follow the [reader's supported profile](../openapi/README.md#supported-profile).
Parameters use wire values for array elements and object members. Headers
remain available as HTTP headers. Codecs do not enforce all schema constraints.
Use the [message checks](../openapi/src/messages.blood) separately for payload
validation. Run `blood test openapiblood` for compiler tests and the
[pinned client test](../antfly/README.md#test-the-generated-client) for
[Antfly](https://github.com/antflydb/antfly) interoperability.
