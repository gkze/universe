# OpenAPI

Read the HTTP operations of a bundled [OpenAPI 3.0](https://spec.openapis.org/oas/v3.0.3.html)
or [3.1](https://spec.openapis.org/oas/v3.1.1.html) contract in
[Blood](https://blood-lang.org). The [library](package.blood) has no I/O
capabilities.

## Read a contract

Call [`openapi.parse`](src/operations.blood) with the contents of a single
[JSON](https://www.rfc-editor.org/rfc/rfc8259) or JSON-compatible
[YAML](https://yaml.org/spec/1.2.2/) document. The [model](src/model.blood)
retains the document as `Api.root` alongside these indexes.

- `Api.operations` preserves each path, lowercase method and operation ID.
  [Parameters](src/parameters.blood) inherit by location and name with
  operation-level overrides. [Security](src/security.blood) inherits from
  the document unless the operation supplies its own choices.
- The request and each response retain the declared media types and
  resolved schema locations. An empty schema location means that the media
  type declares no schema. Response headers retain their names. Inspect the
  original document for header schemas, descriptions and extensions.
- `Api.schemas` maps component locations to their preferred names, including
  aliases. Locations use plain [JSON Pointer](../json-pointer) syntax.
  [`lookup` and `target`](src/document.blood) navigate locations and follow
  local references respectively. A failure carries a location and reason.

## Supported profile

Provide an info title and version, a paths object, unique operation IDs,
schema-based parameters with a single explicit type and documented
responses. The caller selects the server. The supported security choices
are anonymous access, HTTP Basic, bearer and one named API key header.
Bundle external documents first. The reader rejects cyclic reference
chains during lookup, duplicate mapping keys, YAML aliases and tags, paths
with ambiguous templates, unsupported credential combinations, media
encoding overrides, callbacks and webhooks.

The reader checks the fields needed to describe HTTP operations. It leaves
nested schema references and schema validation to the consumer. It does
not validate every specification keyword or implement dynamic scope.
Use [the validation adapter](src/validation.blood) with the right dialect for
checking schema constraints.

## Verify

Run `blood test packages/openapi/src` from the [workspace](../../workspace.blood)
for the [contract tests](src/operation_tests.blood). A path avoids the
name collision with the HTTP package's own `openapi` function.

The optional [acceptance test](src/acceptance_tests.blood) checks all
372 operations, 61 memory operations and 1,258 schema components in
[Antfly v0.3.12](https://github.com/antflydb/antfly/blob/v0.3.12/openapi.yaml).
Set `ANTFLY_OPENAPI_SUITE` to its local file path and run
`BLOOD_NO_VERDICT_CACHE=1 blood test packages/openapi/src --show-output`.
Set `REQUIRE_ANTFLY_OPENAPI_SUITE=1` to fail if the path is missing.

## Check payloads

The [validation adapter](src/validation.blood) uses the native
[JSON Schema](../json-schema) engine. Call `api.prepare(pointer, .Request)`
or `api.prepare(pointer, .Response)` once and reuse `validate(value)` on the
result. Only reachable schema locations enter the program. Local references
keep their document scope and recursive references remain finite. Findings
map back to the original schema pointers. Request and response projections
account for read-only and write-only properties. OpenAPI 3.0 uses nullable
types and boolean exclusive bounds. OpenAPI 3.1 uses Draft 2020-12.

For offline consumers, `openapi.bundle_schema(api.root, pointer)?`
returns a self-contained schema with its dialect and reachable local
references. Keep the dialect alongside the serialized schema value.
Compile it with `jsonschema.compile` to reuse a reference index across
values or inspect matching union branches. Bundled pointers refer to
the local definitions. Use `api.prepare` when findings need to point
back into the original document.

[Message checks](src/messages.blood) select declared JSON payloads by media
type and status. Call `api.check_parameter` on a decoded scalar string,
`api.check_request` with the operation, media type and optional JSON value,
or `api.check_response` with the operation, status, media type and optional
JSON value. Omission differs from an explicit JSON null. A response with
documented content requires a body unless HTTP forbids it. Exact statuses
take precedence over ranges and defaults. Exact media types take precedence
over wildcards.

An invalid instance returns a report with `valid: false`. Invalid schemas
and unsupported features fail separately. The adapter rejects embedded
schema resources, dynamic references, non-pointer references and non-JSON
media. Use the [validation tests](src/validation_tests.blood) as examples.

For an optional preparation sweep set `ANTFLY_VALIDATION_SUITE` to the
same contract path as above. Run `BLOOD_NO_VERDICT_CACHE=1 blood test
packages/openapi/src --show-output --timeout 600`. The sweep prepares
distinct parameter and JSON body schemas in each direction. Actual instance
validation and live server interoperability require separate checks.

The [acceptance suite](src/acceptance_tests.blood) also validates concrete
values against a parent `anyOf` and two branches independently. A payload
can satisfy both a specific API error and its general form. An empty list
can represent different kinds of embedding input. Preserve the value when
the document provides no unique branch selection. The suite also checks
that a `oneOf` parent rejects values accepted by multiple members. It
tests disjointness using wire types, required properties, closed objects
and enum constraints. A failed disjointness proof needs a concrete
witness before concluding that two branches overlap.
