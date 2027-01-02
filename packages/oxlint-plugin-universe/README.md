# oxlint-plugin-universe

The repository's own [Oxlint](https://oxc.rs/docs/guide/usage/linter) rules, an Oxlint JS plugin
(`@universe/oxlint-plugin`) loaded through [`.oxlintrc.json`](../../.oxlintrc.json)'s `jsPlugins`.
Its rules are named `universe/<rule>`.

## Rules

| Rule                                                              | Reports                                                                                    |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| [`cli-flag-short-and-long`](src/rules/cli-flag-short-and-long.ts) | An `effect/cli` `Flag` missing either a short single-character or a long option name       |
| [`module-comment-style`](src/rules/module-comment-style.ts)       | Module documentation with inline delimiters or misaligned or missing stars                 |
| [`no-import-extension`](src/rules/no-import-extension.ts)         | A `#` subpath import written with an extension (`#Script.ts`); the `"imports"` map adds it |
| [`split-long-strings`](src/rules/split-long-strings.ts)           | An over-width, provably widened string literal that can be safely split with `+`           |

Rules are written with `@oxlint/plugins`' `defineRule` and [Effect](https://effect.website)'s data
modules (a visitor is called synchronously, so it runs no Effects). Their
tests run under Node's test runner ([hk](https://hk.jdx.dev)'s `node-test` step), as Oxlint's rule
tester expects.

## Module documentation

Module headers are optional. Put the opening and closing delimiters on their
own lines, even for a single sentence. Run `oxlint --fix` to align the stars
and move the delimiters without rewrapping the prose.

```ts
/**
 * Builds the command registry.
 */
import { Command } from "effect/cli";
```

The rule checks the first leading [JSDoc](https://jsdoc.app/) block before
an import. It skips shebangs, lint directives and license notices. In a file
that starts with a declaration, separate the module header from the declaration
with a blank line or use a file tag such as `@module`. This leaves documentation
attached to the declaration free to use a single line.
