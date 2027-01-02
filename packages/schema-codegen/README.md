# Schema codegen

In-memory [JSON Schema](https://json-schema.org/specification) to
[Effect](https://effect.website) `Schema` AST code generation pipeline:

1. **Validate & bundle** via [`@universe/hyperjump-effect`](../hyperjump-effect).
2. **Normalize & lower** to `SchemaPlan`: Effect's `JsonSchema` module
   normalizes Draft 4/6/7/2020-12 and OpenAPI inputs to Draft 2020-12
   ([`src/Plan.ts`](src/Plan.ts)), then fail-closed lowering preserves integer
   and numeric/string/array bounds, typed `additionalProperties`, tuple rest
   items, and bundled cross-document references by `$id`
   ([`src/JsonSchemaLower.ts`](src/JsonSchemaLower.ts)). Unsupported constructs
   return a typed error instead of degrading to `Schema.Unknown`.
3. **Construct & emit TypeScript AST** via `oxc_ast` + `oxc_codegen`
   ([`src/native.rs`](src/native.rs)). The `#native` addon loads lazily when
   emission runs, so importing the CLI does not require a built addon.
4. **Pre-disk in-memory gates** ([`src/Pipeline.ts`](src/Pipeline.ts)):
   format (`oxfmt`), lint ([`@universe/oxlint-effect`](../oxlint-effect)), and
   type-check ([`@universe/tsrs-effect`](../tsrs-effect)) before any bytes
   touch the destination file.
5. **Atomic commit** (or `--check` drift verification for `hk`).
