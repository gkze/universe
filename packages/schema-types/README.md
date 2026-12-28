# Schema types

Generate typed [Blood](https://blood-lang.org) models and their JSON codecs
from a bundled document. This package depends on
[OpenAPI](../openapi), [JSON Schema](../json-schema), [JSON Pointer](../json-pointer) and
[Blood source](../blood-source). It needs no filesystem, network or compiler
capabilities.

## Generate standalone models

Pass [`generate`](src/models.blood) a `std.json.Value`, a map from plain
[RFC 6901](https://www.rfc-editor.org/rfc/rfc6901) pointers to preferred
type names, and a namespace. Each pointer must select a schema. The containing
document can itself be a schema, or a bundle such as an
[OpenAPI](https://spec.openapis.org/oas/v3.0.3.html) document.

```blood
let roots = Map.new<str, str>()
roots.insert("/components/schemas/Invoice", "Invoice")
let models = schematypes.generate(document, roots, "billing")?
```

Write `models.source` as a Blood file in that namespace. The generated
code uses the standard library. Models with [runtime branch validation](src/validators.blood)
also require the JSON Schema package and its dependencies. The
[OpenAPI client generator](../openapi-blood) packages those dependencies.
Use `models.names` to look up the
allocated names by pointer, including nested models and referenced targets.
Supply roots in a stable order for reproducible names. Bundle external resources
and resolve anchors to local pointer fragments before generation.

- [Records](src/records.blood) expose named fields. A missing optional
  field is `.None`. For an optional nullable string, `.Some(.None)` encodes
  explicit null. A required nullable field still needs its key on the wire.
  A missing required member fails decoding. Recursive inline fields use
  `SchemaLink<T>` around a `Box<T>`.
- Extra keys round-trip in `additional`, typed when an additional-property
  schema is provided. Declared keys take precedence if a caller also inserts
  them into this map. A closed schema can still round-trip unknown members
  through the codec. Validate separately when accepting input.
- Numbers use `std.json.Number` to retain precision and spelling.
  [String, boolean and numeric enums](src/alternatives.blood) retain unknown
  values in `Unrecognized`. Numeric cases match exact spellings so that
  `4.09e2` round-trips even if only `409` appears in the enum. A singleton
  null enum gets a `Null` case. In a nullable enum, the surrounding
  `Option` handles an explicit null member and the remaining choices
  keep their typed variants regardless of order.
- [Single-branch compositions](src/intersections.blood) expose a typed
  `value`. An object intersection collects fields from each `allOf` branch,
  unions their required names and keeps undeclared members in `additional`.
  Later declarations of the same key supply its field type. Use branch
  views to inspect other constraints on that key. Pure alias cycles use
  a raw payload to avoid unbounded recursion.
- [Union enums](src/unions.blood) carry a typed payload per branch.
  The decoder checks each selected payload against the original JSON,
  preserving array order and number spellings. Object member order can
  change at any nesting level. Named branch payloads use `SchemaLink<T>`
  to bound the size of recursive enums.
- Shape guards consider wire kinds, required and closed keys, property
  types, explicit discriminators and string enum guards. For inline array
  branches it checks every element against the item shape. An empty array
  cannot distinguish branches by item type.
- [Disjointness analysis](src/disjoint.blood) checks every pair of
  alternatives. Distinct wire kinds, incompatible required fields,
  closed keys and mutually exclusive string tags can establish separation.
  Integer and number share a wire kind. Two array branches with distinct
  item shapes need at least one nonempty constraint to exclude overlap at
  `[]`. Nested proofs are depth limited. A discriminator mapping alone
  does not prove that the schemas exclude each other.
- Proven disjoint unions use shape guards. For other unions in OpenAPI
  3.0 and 3.1 documents, the generator tries to bundle and compile a branch
  [validator](src/validators.blood). For supported schemas it emits a
  constant [instruction table](../json-schema/src/instructions.blood) with
  resolved local references. Each decode and typed view borrows the same
  table and compiled pattern matchers. The evaluation budget and matching
  branch indices are local to each call. Unhandled assertions use the
  full native evaluator.
  With a validator, `oneOf` requires exactly one matching branch.
  No match, ambiguous `oneOf` or failure to recover a lossless typed value
  raises `std.json.Bad`. Retain response bytes to inspect decoding failures.
- [Overlapping alternatives](src/overlap.blood) in `anyOf` can match
  simultaneously. One match produces the corresponding variant. Multiple
  matches produce `.Overlap(item)`. Call `item.matches(1)` for the first
  branch, counting from one in schema order. The first lossless typed
  projection supplies the encoding. The outer enum's `as_*` methods
  derive independent views from it. Without a compiled validator,
  `matches` reports only guarded, lossless shape projections. For example,
  an integer and a number share a wire kind.
- If validation is unavailable and a `oneOf` cannot be proven disjoint,
  or an `anyOf` includes an opaque branch without a shape guard, the
  decoder keeps ambiguous or unprojectable JSON in `Unresolved`.
- Use `as_*` and `from_*` methods to read or construct individual branches,
  including when several share a wire shape. Explicit union constructors
  retain the chosen variant in memory. Decoding again evaluates the
  wire value independently. Explicit discriminator mappings
  also get `as_tag_*` and `from_tag_*` methods that check the tag.
- `models.dynamic` lists pointers for named wrappers whose entire payload
  is dynamic JSON. `models.fallback` lists union enums with an
  `Unresolved` case. The other union lists are `models.disjoint` for
  pairwise proofs, `models.validated` for runtime-checked `oneOf` and
  `models.overlapping` for typed `anyOf` with an overlap case.
  These lists exclude free-form fields and map entries.

These codecs describe wire shapes. A successful projection does not prove
a schema match, uniqueness of a union alternative, or compliance with
numeric bounds, patterns and other constraints. Apply a compatible
[validation engine](../json-schema/src/validation.blood) to the original
instance when these matter. JSON object member ordering and whitespace may
change during a round trip.

## Project closed records into declarations

Use [`declarations`](src/types.blood) for callers that need editable
[Blood declarations](../blood-source/src/source.blood) before rendering.
Supply a checked Draft 2020-12 schema, the index obtained from its engine
and a root type name. Call `bloodsource.render` with a namespace and those
declarations. This smaller projection accepts closed records with explicit
properties, scalars, arrays with one item schema and shared static references.
Unsupported shapes return a reason and the offending pointer.

## Verify

Run `blood test schematypes --show-output` from the workspace root. The
[codec tests](src/models_tests.blood) generate a standalone temporary
package and run its tests with the Blood compiler on the path. The
[declaration tests](src/types_tests.blood) also use the validation engine.
