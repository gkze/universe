// Run by Node's test runner (`node --test`): RuleTester refuses other runtimes.
import { describe, it } from "node:test";
import { RuleTester } from "oxlint/plugins-dev";
import rule from "#rules/no-import-extension";

// The describe and it of node:test return promises its runner tracks;
// RuleTester expects plain callbacks, so hand it wrappers that leave them to
// the runner.
RuleTester.describe = (text, method) => {
  void describe(text, method);
};
RuleTester.it = (text, method) => {
  void it(text, method);
};

new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } }).run(
  "no-import-extension",
  rule,
  {
    valid: [
      'import { a } from "#foo";',
      'import data from "#data.json" with { type: "json" };',
      'import hljs from "highlight.js";',
      'import { b } from "./bar.ts";',
      "const m = await import(specifier);",
    ],
    invalid: (
      [
        ["ts", 'import { a } from "#foo.ts";', 'import { a } from "#foo";'],
        ["js", "import { a } from '#dir/foo.js';", "import { a } from '#dir/foo';"],
        ["mts", 'import { a } from "#foo.mts";', 'import { a } from "#foo";'],
        ["tsx", 'import { A } from "#foo.tsx";', 'import { A } from "#foo";'],
        ["export from", 'export { a } from "#foo.ts";', 'export { a } from "#foo";'],
        ["export *", 'export * as F from "#foo.js";', 'export * as F from "#foo";'],
        ["type import", 'import type { A } from "#foo.ts";', 'import type { A } from "#foo";'],
        ["dynamic", 'await import("#foo.ts");', 'await import("#foo");'],
      ] as const
    ).map(([name, code, output]) => ({
      name,
      code,
      output,
      errors: [{ messageId: "extension" }],
    })),
  },
);
