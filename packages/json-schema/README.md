# Validate and inspect JSON schemas

Use [JSON Schema](https://json-schema.org/specification) from
[Blood](https://blood-lang.org) without depending on an API description
or a code generator.

## Library

- [Parse](src/schema.blood) a JSON object or boolean with `jsonschema.parse`.
  The document retains unknown vocabulary keywords and the original number
  lexemes. A declared dialect takes precedence over the fallback passed to
  `parse_with`, which defaults to Draft 2020-12 in `parse`.
- Register external schemas with `Registry.add`, keyed by their absolute
  retrieval URIs. The registry rejects duplicate keys. Retrieval URIs and
  the identifiers declared inside schemas can differ.
- Provide an [engine](src/validation.blood) to check a schema against its
  metaschema, validate instances, inspect resources or make a compound
  document. An invalid instance produces a report with locations. Failure
  to resolve a resource or run the engine raises an error.
- Inspect a document to obtain static and dynamic locations and links.
  Pass a [JSON Pointer](../json-pointer) naming a reference keyword to
  `Index.resolve`. Use `Index.lookup` with the indexed document and a
  canonical URI to borrow its target. Dynamic scope depends on evaluation.
  Bundle first to bring external resources into one index.

```blood
let schema = jsonschema.parse(r#"{"type":"integer"}"#)?
let value = std.json.Value.parse("42")?
provide { jsonschema.Engine.Native } {
    let registry = jsonschema.Registry.new()
    let checked = jsonschema.Engine.check(registry, schema)?
    if checked.valid {
        let report = jsonschema.Engine.validate(registry, schema, value)?
        assert report.valid
    }
}
```

## Choose an engine

Use [the native provider](src/native.blood) for in-process evaluation without
filesystem, process or network access. For repeated validation, build
`let program = jsonschema.compile(registry, schema)?` once and call
`program.validate(instance)?` on each value. The program snapshots resources
and indexes. Evaluation reports the first failed constraint with schema and
instance pointers. A depth limit of 128 and a budget of one million schema
visits bound reference and applicator expansion per validation.

Call `program.matching_branches("oneOf", instance)?` or use `"anyOf"`
to inspect alternatives at the root, following root references. The
result lists every matching zero-based index in declaration order.
An empty list means no branch matched. Missing keywords and evaluation
errors fail separately. Use `validate` to check the parent, including
sibling constraints and the requirement that exactly one `oneOf` branch
matches.

For repeated branch selection on a normalized [OpenAPI bundle](../openapi/src/validation.blood),
use [`branch_plan`](src/instructions.blood) once and pass its result to
[`match_plan`](src/plan.blood) for each value. The table uses absolute
offsets to share definitions, including recursive references. It targets the
default registry and the same zero-based branch order as
`Program.matching_branches`. For schemas with patterns, prepare a
`plan_pattern` for each distinct pattern and use `match_plan_with_patterns`
to reuse its compiled matcher. Only pass tables from the matching compiler
version. They are internal instructions for trusted generated code.

The compiler supports single types, scalar enums, numeric bounds, string
patterns and lengths, array items and lengths, object keys and sizes,
composition, negation and numbered local references. Unsupported assertions return
`Error.Unsupported`. Use the full program for other schemas, custom
registries, parent validation and detailed diagnostic locations.

The native provider targets [Draft 2020-12](https://json-schema.org/draft/2020-12).
It recognizes selected [OpenAPI 3.0](https://spec.openapis.org/oas/v3.0.3.html)
schema semantics when given `jsonschema.OPENAPI_30` as the fallback dialect,
including nullable types, boolean exclusive bounds and reference siblings.
Set `Registry { direction: .Request }` or `.Response` to omit forbidden
properties from required names and reject them when present. The default
`.Both` checks schemas without excluding read-only or write-only properties.
Use a schema root with its own resolved resources. A whole OpenAPI document
requires separate processing of its non-schema references.

The native provider accepts registered [Draft 7](https://json-schema.org/draft-07)
and [Draft 2019-09](https://json-schema.org/draft/2019-09) documents for
cross-draft references. It handles their tuple syntax, keyword differences
and Draft 7 reference siblings. Keep mixed dialects in separate registry
entries. The native engine does not support switching dialects inside one
document, Draft 7 fragment identifiers or Draft 2019-09 recursive references.
For newer JSON Schema dialects, set `Registry { legacy_dependencies: true }`
to enforce both property lists and schemas in the removed `dependencies`
keyword. Draft 7 always enforces it.

- [Resource indexing](src/resolution.blood) tracks embedded identifiers, static
  anchors and dynamic anchors. The [bundler](src/bundle.blood) embeds registry
  entries into `$defs`. Supply a stable absolute root identifier. A distinct
  canonical identifier and retrieval URI cannot both survive this operation,
  so bundling rejects such aliases.
- [Keyword checking](src/check.blood) verifies structural constraints on known
  keywords. Use the external provider for full metaschema checks, custom
  vocabulary semantics and older dialects. The native provider recognizes
  validation and format-assertion flags on registered custom vocabularies.
- [Numeric validation](src/numbers.blood) compares decimal coefficients and
  exponents directly. Exponent magnitude above one million and divisors with
  more than 18 significant digits return unsupported errors.
- [Patterns](src/pattern.blood) use Blood's [regex package](https://github.com/anomalyco/blood/tree/v0.0.20/pkg/regex)
  with translation of common character classes. The `regex` format checks
  syntax and accepts valid backreferences and lookbehind. Matching those
  expressions in `pattern` or `patternProperties` remains unsupported.
  [Format checks](src/formats.blood) include calendar,
  address, [hostname](src/hostname.blood) and [URI](src/uri_syntax.blood)
  syntax. Hostname contextual and bidirectional checks cover a subset of
  [IDNA](https://www.rfc-editor.org/rfc/rfc5892), so the published vectors
  alone do not establish complete Unicode support.

The [Sourcemeta provider](src/sourcemeta.blood) uses the
[JSON Schema CLI](https://github.com/sourcemeta/jsonschema) locked by
[mise](../../mise.lock). Each call creates temporary JSON files, starts a
process and cleans up on return. Use a trusted local environment. The
provider leaves HTTP fetching disabled and uses an explicit resolver map.
Object bundle roots require a stable absolute identifier so a temporary
file path cannot become their published identity. Boolean roots pass through.
Format assertion is opt-in through `Registry.assert_formats`.

## Verification

Run `blood test jsonschema` for [local contracts](src/schema_tests.blood).
The [conformance runner](src/conformance_tests.blood) also accepts the
[pinned JSON Schema Test Suite](https://github.com/json-schema-org/JSON-Schema-Test-Suite/tree/5010d028b8ad1ae1cce4ee85e495730cd38f374a/validation).
Run from the workspace root with verdict caching disabled because the
fixtures and the validator live outside the compiler store.

```sh
git clone https://github.com/json-schema-org/JSON-Schema-Test-Suite "$TMPDIR/schema-suite"
git -C "$TMPDIR/schema-suite" checkout --detach 5010d028b8ad1ae1cce4ee85e495730cd38f374a
export JSON_SCHEMA_SUITE="$TMPDIR/schema-suite/validation/tests"
BLOOD_NO_VERDICT_CACHE=1 blood test jsonschema -k published --timeout 300 --show-output
```

This runs both providers against the top-level Draft 2020-12 groups, including
registered external schemas and both format behaviors. It also exercises
the native pointer parser against the format assertion vectors.
For a native-only run, select `-k 'published native'`. Opt into the 211
optional Draft 2020-12 cases separately with the same pinned checkout.
This enables legacy dependencies for the optional run. Both runs use the
suite's draft compatibility ranges and assert exact counts. Proposal and
annotation suites remain separate.

```sh
export JSON_SCHEMA_OPTIONAL_SUITE="$JSON_SCHEMA_SUITE/optional"
BLOOD_NO_VERDICT_CACHE=1 blood test jsonschema \
  -k 'published native optional' --timeout 300 --show-output
```

[Schema types](../schema-types) is a separate consumer. Its supported type
shapes do not limit validation. Older dialects follow the installed engine.
For example, the CLI refuses a Draft 7 or earlier root reference when
bundling would change sibling keyword semantics. This also affects validation
of those documents. Engine refusals are distinct from invalid instances.
