# Generate Effect services from Blood

Use [Blood](https://blood-lang.org) `@export` declarations to define the native
interface once. [The generator](src/Generate.ts) turns the compiler's C header
into a typed [Effect](https://effect.website) service, a scoped live layer and
a `Schemas` object. Each exported method has an input and a result schema.
For example, `Schemas.transfer.input` validates the slice kinds and rejects
overlapping writable arguments. The service uses these same schemas before
calling the library and after checking for a native trap. A no-argument or
void position uses `Schema.Void`.

## Build and check

Build a shared library and its matching header in the same `blood build`
invocation with `--emit cdylib --emit-header`. Add `@universe/blood-effect`
as a workspace dependency and pass the header, library and destination to
[the command](src/Cli.ts). Use `--check` to verify the generated source.

```sh
universe blood-effect .build/graph.h .build/graph.dylib src/Graph.ts
```

The PascalCase filename supplies the service name. Choose a name that leaves
the generated module's imports, globals and slice types unshadowed.
The generator uses [Clang](https://clang.llvm.org/) from the [Swift](https://www.swift.org/)
toolchain pinned in [mise.toml](../../mise.toml) to read the declarations.

At activation, [mise](https://mise.jdx.dev) supplies its selected installation
as `BLOOD_EFFECT_SWIFT_ROOT`. Run the command through `mise exec` after
changing the pin so an old shell cannot select a stale toolchain. Outside
an activated environment, the default configuration treats an unset or
empty variable as missing and asks `mise where swift`. An explicit selection
must be absolute. If its Clang fails, generation stops. Every service request
still parses the header before looking up an emission.

Use the compiler's built-in headers and quoted includes relative to the
input header. The [reader](src/Generate.ts) starts Clang with an empty
`PATH`, no inherited environment, `--no-default-config` and `-nostdlibinc`.
An ambient `CPATH`, a neighboring `clang.cfg` or host framework search
can otherwise change which declarations reach the generator. This narrows
implicit search. Explicit paths in trusted headers still reach the host.
The [consumer test](src/Generate.integration.ts) checks a private compiler
copy, an injected configuration and removal of the selected built-ins.

If mise warns that it cannot read the [lockfile](../../mise.lock), use
a compatible version before comparing builds. An older release can select
a different compiler even when `mise where swift` matches the active root.
Check the reported version against the pin.

[The service emitter](src/service.rs) builds a [TypeScript](https://www.typescriptlang.org/)
syntax tree with [Oxc](https://oxc.rs). Its [shared builder](src/ast.rs)
owns the syntax nodes for one module.
[The in-memory check](src/TypeScript.ts) runs [Oxfmt](https://oxc.rs/docs/guide/usage/formatter)
and then [oxlint-effect](../oxlint-effect) on the formatted source at its
destination filename. [Isomer's SwiftPM projection](../isomer/src/SwiftDiscovery.ts)
uses the same checker. Both tools use library APIs. The native linter reads the
[repository rules](../../.oxlintrc.json). A diagnostic blocks publication of
the whole batch. Use distinct destinations in existing directories.
The generator resolves parent directory links before checking for duplicate
outputs. On macOS it also rejects filenames that differ only in case or
Unicode normalization. It compares the exact bytes at all destinations
before replacing each changed file atomically. [Isomer](../isomer)
can supply a [cached emitter](../isomer/src/Projection.ts). The emitter
receives all requests in destination order. [Generation](src/Generate.ts)
requires one result per request before any write. Its
[observation](src/abi.rs) retains the declaration fields consumed by the
decoder and drops process-local addresses from the parsed header.
Both direct and cached emission go through the same checks. The
[hk checks](../../.config/hk.pkl) also exercise JavaScript plugins and
type-aware rules outside the native linter. Run `mise run oxlint-effect:build`
if the native addon is missing.
The generated module locates the library relative to itself at runtime.
Keep the generated module with its consumer and rebuild the library locally.

For checked-in modules, pass `provenance` with a project-relative `source`,
a short `purpose` and a `regenerate` command. The generator adds those fields
and the SHA-256 of the ABI header or schema declarations before formatting
and comparison. A cache hit still checks the whole file.

## Generate JSON schemas from Blood declarations

This independent path needs no C header. For default JSON records and
externally tagged variants, derive
`std.Json` and `bloodeffect.Schema`. The [deriver](src/declaration.blood)
returns typed records describing the names, variants, fields and vector
nesting. Supply the JSON array as `declarations` alongside the destination
`output` in the `modules` passed to `generate` in
[Generate.ts](src/Generate.ts). The [schema emitter](src/declarations.rs)
validates the entire set before printing it. Include every referenced
declaration once and use unique names. Recursive references use delayed
schemas. The emitter binds nested calls before they exceed the lint
limit and derives references to eager dependencies from their schema
types. The [consumer test](src/Generate.integration.ts) compiles a
recursive tree with an eager leaf. See [Isomer](../isomer) for a consumer.

In Isomer, one [generation request](../isomer/src/Bindings.ts) supplies
two different descriptions of the same boundary. The service describes
how to call a function. The schema describes how to read its messages.

```mermaid
flowchart TD
  accTitle: Two inputs to the Isomer binding generator
  accDescr: The C header and protocol declarations feed separate emitters.
  header["isomer.h"] -->|Clang| service["Service emitter"]
  declarations["engine schema"] --> schema["Schema emitter"]
  service -->|Native.ts candidate| checks["Format and lint both modules"]
  schema -->|Schema.ts candidate| checks
  checks -->|Pass| compare["Compare both destinations"]
  checks -->|Diagnostic| stop["Leave both files untouched"]
```

For example, adding a variant to a reply can change
[Schema.ts](../isomer/src/Schema.ts) while the function still takes
the same byte buffers in [Native.ts](../isomer/src/Native.ts).
Use the [binding check](../isomer/README.md#measure-binding-reuse) to
see which generator ran and whether either file changed.

The schema describes canonical encoded values. Strings, booleans, named
references and up to 64 nested vector layers are supported. JSON indices
use the safe nonnegative integer subset of `u64`. Defaulted booleans must
appear in canonical output. Keep unparsed requests in Blood when duplicate
keys or numeric token spelling affect validity.

## Calling the service

Provide `GraphLive` around the work that uses `Graph`. Each exported function
becomes an Effect returning the native result or failing with a
[`BloodError`](src/Runtime.ts). The shared runtime registers the calling
thread while scopes are open and reads the trap code immediately after
each call. A successful load stays resident for the life of the worker.
If loading fails, a later acquisition can try again. Calls on a service from
a closed scope fail even if another scope still holds the library.

The [supported ABI](src/abi.rs) covers fixed-width integers, floats,
numeric slices, and void results on 64-bit hosts. Pass a typed array for each
slice. Every execution reads each argument once and uses the typed array's
native element kind and count to check and pass the same view to Blood. Give each
writable slice exclusive access until the call returns. The runtime checks
overlap within the call and rejects shared array buffers. Keep externally
aliased memory stable until the call returns.
Integer arguments must fit their native range. Pass an exactly representable
value for `f32` (use `Math.fround` to choose rounding explicitly). Unsupported signatures
such as unpaired pointers and callbacks fail generation.

Generated modules use [Bun FFI](https://bun.sh/docs/runtime/ffi), which is
experimental. Calls run synchronously on the worker. Keep the meaning of
status codes, ownership of native handles, and retry rules in the consumer.

## Generate Blood imports from native exports

The [import emitter](src/imports.rs) uses [Syn](https://docs.rs/syn/)
to inspect selected C exports in [Rust](https://www.rust-lang.org/) sources.
The [Isomer bootstrap](../isomer/src/bootstrap.blood) supplies the symbol
selection and pointer roles. A pointer alone cannot say whether its caller
is lending a slice, passing a handle or receiving an output. The emitter
checks the signature against these roles and reads the integer representation
of a fieldless status enum from the pinned SDK. An ambiguous export, missing
annotation or unsupported representation stops generation before linking.
Use `word_out` for a single mutable `u64` output such as the length of
a bounded read. The `out` role requires a pointer to a pointer.
The emitter rejects conditional compilation on a selected function,
its parameters, its status enum or any variant. An inner condition applies
only to declarations from that source file.

Add `constants=Status prefix=DB_` to the selection to expose the numeric
values of a Rust `Status` enum in the same namespace as the service.
For example, `WriteConflict = 1` becomes `DB_WRITE_CONFLICT` with value
`1`. Supply one unconditional, fieldless `#[repr(u32)]` enum with explicit
unsuffixed decimal literals. The emitter rejects duplicate values and
names that collide after [heck](https://docs.rs/heck/) converts them to
upper snake case. The consumer decides which errors permit a retry.
