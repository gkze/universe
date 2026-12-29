import { RuleTester } from "#RuleTester";
import rule from "#rules/module-comment-style";

const statement = 'import "pkg";';
const declaration = "/** A public value. */\nexport const value = 1;";
const block = "/**\n * Module.\n */";
const directive = "/* oxlint-disable import/max-dependencies */";

new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } }).run(
  "module-comment-style",
  rule,
  {
    valid: [
      "",
      statement,
      declaration,
      `${statement}\n${declaration}`,
      `${block}\n${directive}\n${statement}\n${declaration}`,
      `${block}\n\n${declaration}`,
      `// Summary.\n/* Note. */\n${statement}`,
      `/** @license MIT */\n${statement}`,
      `/**\n * @license MIT */\n${statement}`,
      `/** Copyright (c) Example. */\n${statement}`,
      `/** Vendor code. @license MIT */\n${statement}`,
      `/** Vendor code.\n * @copyright Example */\n${statement}`,
      `/** Vendor code.\n * @preserve */\n${statement}`,
      `/** SPDX-License-Identifier: MIT */\n${statement}`,
      `/** @jsx h */\n${statement}`,
      `/*** Banner ***/\n${statement}`,
      `/**\n * Summary.  \n * Next.\n *\n *     code();\n */\n${statement}`,
    ],
    invalid: [
      ...(
        [
          ["short", "/** Module. */", block],
          ["inline opener", "/** Module.\n */", block],
          ["inline closer", "/**\n * Module. */", block],
          ["unstarred emphasis", "/**\n**Bold**.\n */", "/**\n * **Bold**.\n */"],
          ["both", "/** First.\n * Last. */", "/**\n * First.\n * Last.\n */"],
          ["margin", "  /**\n   *Module.\nUnstarred.\n  */", "/**\n * Module.\n * Unstarred.\n */"],
          [
            "markdown",
            "/** **Bold**.\n *\n *     code(); */",
            "/**\n * **Bold**.\n *\n *     code();\n */",
          ],
          ["directive", `/** Module. */\n${directive}`, `${block}\n${directive}`],
          ["license", "/** @license MIT */\n/** Module. */", `/** @license MIT */\n${block}`],
        ] as const
      ).map(([name, input, expected]) => ({
        name,
        code: `${input}\n${statement}\n${declaration}`,
        output: `${expected}\n${statement}\n${declaration}`,
      })),
      {
        name: "documentation only",
        code: "/** Module. */",
        output: block,
      },
      {
        name: "after a directive on the same line",
        code: `${directive} /** Module. */\n${statement}`,
        output: `${directive}\n${block}\n${statement}`,
      },
      {
        name: "shebang with CRLF",
        code: `#!/usr/bin/env bun\r\n/** Module. */\r\n${statement}`,
        output: `#!/usr/bin/env bun\r\n${block.replaceAll("\n", "\r\n")}\r\n${statement}`,
      },
      {
        name: "same line as import",
        code: `/** Module. */ ${statement}`,
        output: `${block}\n${statement}`,
      },
      {
        name: "separate from declaration",
        code: `/** Module. */\n\n${declaration}`,
        output: `${block}\n\n${declaration}`,
      },
      {
        name: "explicit file tag",
        code: "/** @module Example */\nexport const x = 1;",
        output: "/**\n * @module Example\n */\nexport const x = 1;",
      },
    ].map(({ name, code, output }) => ({ name, code, output, errors: [{ messageId: "style" }] })),
  },
);
