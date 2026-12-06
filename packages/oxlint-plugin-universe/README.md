# oxlint-plugin-universe

The repository's own [Oxlint](https://oxc.rs/docs/guide/usage/linter) rules, an Oxlint JS plugin
(`@universe/oxlint-plugin`) loaded through [`.oxlintrc.json`](../../.oxlintrc.json)'s `jsPlugins`.
Its rules are named `universe/<rule>`.

## Rules

| Rule                                                              | Reports                                                                                    |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| [`cli-flag-short-and-long`](src/rules/cli-flag-short-and-long.ts) | An `effect/cli` `Flag` missing either a short single-character or a long option name       |
| [`no-import-extension`](src/rules/no-import-extension.ts)         | A `#` subpath import written with an extension (`#Script.ts`); the `"imports"` map adds it |

Rules are written with `@oxlint/plugins`' `defineRule` and [Effect](https://effect.website)'s data
modules (a visitor is called synchronously, so it runs no Effects). Their
tests run under Node's test runner ([hk](https://hk.jdx.dev)'s `node-test` step), as Oxlint's rule
tester expects.
