# oxlint-plugin-universe

The repository's own Oxlint rules, an Oxlint JS plugin
(`@universe/oxlint-plugin`) loaded through `.oxlintrc.json`'s `jsPlugins`.
Its rules are named `universe/<rule>`.

## Rules

| Rule                                                      | Reports                                                                                    |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| [`no-import-extension`](src/rules/no-import-extension.ts) | A `#` subpath import written with an extension (`#Script.ts`); the `"imports"` map adds it |

Rules are written with `@oxlint/plugins`' `defineRule` and Effect's data
modules (a visitor is called synchronously, so it runs no Effects). Their
tests run under Node's test runner (hk's `node-test` step), as Oxlint's rule
tester expects.
