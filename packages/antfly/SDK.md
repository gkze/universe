# Build the standalone generated Antfly SDK

Use the [SDK command](src/Cli.ts) to generate a standalone
[Blood](https://blood-lang.org) workspace from the
[Antfly](https://github.com/antflydb/antfly) specification. The emitted
`antflysdk` package is separate from the [handwritten client](src/client.blood).
The [native contract test](src/generated_tests.blood) owns the specification
URL and SHA-256 pin. The target rejects different bytes before building.

## Build and verify

From the repository root, prepare the [Blood workspace](../../workspace.blood)
and use a fresh absolute output directory
with an existing parent and a local specification downloaded as shown in
[the generated client instructions](README.md#test-the-generated-client).
Set `$spec` to that file.

```sh
mise x --no-deps -- blood pkg fetch --frozen
mise x --no-deps -- bun packages/antfly/src/Bin.ts sdk \
  -i "$spec" -o "$output"
mise x --no-deps -- bun packages/antfly/src/Bin.ts verify-sdk \
  -i "$spec"
```

The same commands are available through
[`universe antfly`](../../apps/cli-universe). The
[generator](../openapi-blood) determines workspace membership and emits
the client, HTTP runtime, conditional validators, operation inventory and
specification digest. [Assembly](src/SdkBuild.ts) projects the
[lock](../../package.lock) into this workspace and includes the offline
package sources in `.blood/pkgs`. Copy hidden files when moving the SDK.
`provenance.json` records source, generator, inventory, compiler inputs and
resolved dependency identities. The [SDK builder](src/Sdk.ts)
checks the copied file inventory and [read-only modes](src/SdkModes.ts)
required by Blood for locked mounts. Keep the output directory for a durable copy.

## What verification establishes

[Verification](src/SdkVerify.ts) uses a disposable checkout and adds an
independent consumer package that exercises a generated response model.
Before adding that consumer it compares source and operation inventory with
the [native generator's direct reference modes](src/SdkReference.ts).
It verifies frozen dependency resolution offline and runs the existing
generated contract suite with the pinned input and a local disposable server.
The latter requires the [Antfly executable](mise.toml) on PATH. It exercises
the native generator independently of the packaged client.

[Mutation checks](src/SdkMutations.ts) use a small synthetic contract and
compare exact inventories against fresh generation and compiler checks for
each edit. The controls vary the title, route, validator requirements,
runtime source and unrelated test files. Each case repeats generation and
compilation and compares the package contents with the direct reference.

Compiler scratch stays outside the package. The checks use
the host toolchain and explicit offline dependencies. They do not establish
a network sandbox, cross-host reproducibility or production service coverage.
