# Hyperjump Effect bindings

[Effect](https://effect.website) bindings for
[`@hyperjump/json-schema`](https://github.com/hyperjump-io/json-schema) covering
multi-draft schema validation, validator compilation, `$id`/`$ref` resolution,
Compound Schema Document bundling, and dialect/format pack loaders.

## What it provides

- **`Hyperjump` Effect service** ([`src/Hyperjump.ts`](src/Hyperjump.ts)):
  scoped schema registration (`withRegisteredSchema`), validation
  (`validate`), validator compilation (`compileValidator`), and bundling
  (`bundle`) behind a typed `Context.Service` with normalized tagged errors
  ([`src/Errors.ts`](src/Errors.ts)).
- **Declarative dialect and format loaders** ([`src/Dialects.ts`](src/Dialects.ts)):
  loads any subset or all built-in dialects (`v1`, `draft-04`, `draft-06`,
  `draft-07`, `draft-2019-09`, `draft-2020-12`, `openapi-3-0`, `openapi-3-1`,
  `openapi-3-2`) and format packs (`lite`, `full`).
- **Composable CLI** ([`src/Cli.ts`](src/Cli.ts), mounted as
  `universe hyperjump-effect` in [`apps/cli-universe`](../../apps/cli-universe)):
  `validate` and `bundle` subcommands with `--resolve` (`-r`) support;
  `validate` exits non-zero when the instance fails validation.

## Usage

```ts
import { Hyperjump } from "@universe/hyperjump-effect";
import { dialectURIs } from "@universe/hyperjump-effect/Dialects";
import { Effect } from "effect";

const program = Effect.scoped(
  Effect.gen(function* () {
    const hj = yield* Hyperjump;
    const uri = yield* hj.withRegisteredSchema(
      {
        $schema: dialectURIs["draft-2020-12"],
        type: "object",
        properties: { name: { type: "string" } },
        required: ["name"],
      },
      "https://example.com/person.schema.json",
    );
    return yield* hj.validate(uri, { name: "Ada" }, "DETAILED");
  }),
).pipe(Effect.provide(Hyperjump.layer));
```
