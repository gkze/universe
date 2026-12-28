# Generate Effect services from Blood

Use [Blood](https://blood-lang.org) `@export` declarations to define the native
interface once. [The generator](src/Generate.ts) turns the compiler's C header
into a typed [Effect](https://effect.website) service and a scoped live layer.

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
[The emitter](src/Emit.ts) builds a [TypeScript](https://www.typescriptlang.org/)
syntax tree with the [tsrs compiler API](https://github.com/oxc-project/tsrs/blob/main/docs/NODE_API.md).
It prints the declarations and closes the compiler session.
[Oxfmt](https://oxc.rs/docs/guide/usage/formatter) formats the result.
The generated module locates the library relative to itself at runtime.
Keep the generated module with its consumer and rebuild the library locally.

## Calling the service

Provide `GraphLive` around the work that uses `Graph`. Each exported function
becomes an Effect returning the native result or failing with a
[`BloodError`](src/Runtime.ts). The shared runtime registers the calling
thread while scopes are open and reads the trap code immediately after
each call. A successful load stays resident for the life of the worker.
If loading fails, a later acquisition can try again. Calls on a service from
a closed scope fail even if another scope still holds the library.

The [supported ABI](src/Exports.ts) covers fixed-width integers, floats,
numeric slices, and void results on 64-bit hosts. Pass a typed array for each
slice. Every execution reads each argument once and uses the typed array's
native element kind and count to check and pass the same view to Blood. Give each
writable slice exclusive access until the call returns. Unsupported signatures
such as unpaired pointers and callbacks fail generation.

Generated modules use [Bun FFI](https://bun.sh/docs/runtime/ffi), which is
experimental. Calls run synchronously on the worker. Keep the meaning of
status codes, ownership of native handles, and retry rules in the consumer.
