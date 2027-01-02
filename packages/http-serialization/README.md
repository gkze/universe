# HTTP serialization

Build requests for [OpenAPI](https://spec.openapis.org/oas/v3.0.3.html)
operations in [Blood](https://blood-lang.org) and choose how to consume their
responses. The [package](package.blood) depends only on Blood's
[HTTP library](https://github.com/anomalyco/blood/tree/v0.0.30/pkg/http).
The application provides `http.Call`, typically via `http.Call.FromClient`
over a live client or a stub.

## Build a request

Pass the operation's unexpanded path, scalar wire spellings and a trusted
server base URL to [request](src/request.blood). A trailing slash on the
base is optional. The path must start with a slash. Supply query parameters
separately. Empty substitutions, unresolved parameters, dot segments, invalid
headers and conflicts between supplied headers and generated ones fail
before transport.

```blood
let params: Vec<httpserialization.Parameter> = [
    httpserialization.Parameter {
        name: "id", place: .Path, value: .Scalar("north west")
    },
    httpserialization.Parameter {
        name: "limit", place: .Query, value: .Scalar("10")
    },
]
let req = httpserialization.request(
    .Get, "https://example.org/api", "/jobs/{id}", params, .Absent, .None,
)?
let reply = httpserialization.execute(req)?
```

[Parameters](src/parameter.blood) support simple, label, matrix, form,
space-delimited, pipe-delimited and deep-object styles. Use lists of scalars
or ordered pairs of scalar fields. Nested object conventions are outside
this model. Omit an optional parameter entirely to leave it out. Reserved
query expansion preserves valid percent escapes and protects field and
fragment boundaries. Cookie fields use semicolon separators.

Select `.Absent`, `.Json("null")` or an explicit payload. JSON text is
checked for syntax. For other representations, including vendor types, use
`.Bytes` with an explicit media type. Uploads are buffered. The caller
validates schema constraints and checks `permitted` before applying one
alternative credential scheme. The supported alternatives are anonymous,
Basic, bearer and a named header. Avoid logging requests and credentials.

## Read a response

`execute` returns the status, headers and bytes for all HTTP statuses and
honors the request's response limit. [Media matching](src/media.blood)
compares type, subtype, parameter names and charset case-insensitively.
Declared parameters must match, including quoted values. Extra parameters
are allowed. Repeated Content-Type fields cannot select a decoder. For
streams, call `open`, inspect the status and headers, then move the opened
response into [events or records](src/stream.blood). Both readers close
the body on return, cancellation or failure. A callback returning false
cancels the read. Custom readers must close the linear body handle.

`events` uses Blood's server-sent events parser and its line and event
limits. `records` reads newline-delimited JSON with a caller-supplied
per-record byte limit. It skips empty lines, accepts LF or CRLF and accepts
a final record without a line terminator.

## Exchange a request and response concurrently

Use [`duplex_post`](src/duplex.blood) for a single-use
[HTTP/2](https://www.rfc-editor.org/rfc/rfc9113) request. Pass an empty POST
head, a fresh `http.H2Socket` connected to that origin with
`http.H2Config.streaming()` and an absolute deadline. Connection setup and
certificate trust belong to the caller. The adapter checks the origin and
uses the socket once. It neither redirects nor retries.

Send at most `credit()` bytes per call. An `OverCredit` error consumes no
bytes. Poll for response headers, data and flow-control updates between
writes. A final send ends the upload, and the peer can still return data.
Set deadlines on individual calls and bound the data you retain. The
streaming adapter uses neither the buffered request timeout nor its response
size limit. Process each event before polling again. Close the stream, including
after errors or early cancellation. The [loopback tests](src/duplex_tests.blood)
exercise interleaved delivery.

## Verify

Run `blood test httpserialization` from the [workspace](../../workspace.blood)
to check [parameter encoding](src/parameter_tests.blood),
[transport behavior](src/request_tests.blood) and [stream
cleanup](src/stream_tests.blood) with stubbed calls.
