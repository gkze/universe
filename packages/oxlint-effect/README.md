# oxlint-effect

A prototype: [Oxlint](https://oxc.rs/docs/guide/usage/linter)'s native linter ([Oxc](https://oxc.rs)'s `oxc_linter` crate) running
in-process as an [Effect](https://effect.website) API, through a [napi-rs](https://napi.rs) Node-API module.

```ts
import * as Oxlint from "@universe/oxlint-effect";
import { Effect } from "effect";

const diagnostics =
  yield * Oxlint.lintText("example.ts", source, config).pipe(Effect.provide(Oxlint.Oxlint.layer));
```

## How it fits together

| Part                                                                   | Role                                                                          |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [`src/native.rs`](src/native.rs)                                       | Lints source text in memory, the way Oxlint's language server does            |
| [`src/native.js`](src/native.js), [`src/native.d.ts`](src/native.d.ts) | The loader and types napi-rs generates from [`src/native.rs`](src/native.rs)  |
| [`src/index.ts`](src/index.ts)                                         | Lifts the native calls into Effect, failing with a tagged `OxlintError`       |
| [`Cargo.toml`](Cargo.toml)                                             | Every Oxc crate from the commit tagged `oxlint_v1.94.0`, so they stay one set |

`mise run oxlint-effect:build` builds the module (`.node`, ignored by git);
hk's bun-test step runs it first, and it is skipped while the build is newer
than its sources. JS plugins and type-aware rules live in the Oxlint app, not
in `oxc_linter`, so they don't run here.
