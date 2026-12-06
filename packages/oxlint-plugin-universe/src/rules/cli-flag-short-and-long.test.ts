// Run by Node's test runner (`node --test`): RuleTester refuses other runtimes.
import { describe, it } from "node:test";
import { RuleTester } from "oxlint/plugins-dev";
import rule from "#rules/cli-flag-short-and-long";

RuleTester.describe = (text, method) => {
  void describe(text, method);
};
RuleTester.it = (text, method) => {
  void it(text, method);
};

new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } }).run(
  "cli-flag-short-and-long",
  rule,
  {
    valid: [
      'const f = Flag.Boolean("check").pipe(Flag.withAlias("c"));',
      'const f = Flag.String("suite").pipe(Flag.withDefault("fast"), Flag.withAlias("s"));',
      'const f = pipe(Flag.Boolean("dry-run"), Flag.withAlias("n"), Flag.withDescription("Dry run"));',
      'const f = Flag.withAlias(Flag.Boolean("verbose"), "v");',
      'const f = Flag.withAlias(Flag.withDefault(Flag.Boolean("check"), false), "c");',
      'const f = Flag.Boolean("v").pipe(Flag.withAlias("verbose"));',
      'const f = Flag.Boolean("check").pipe(Flag.withDescription("x")).pipe(Flag.withAlias("c"));',
      'const other = Other.Boolean("check");',
    ],
    invalid: [
      {
        name: "missing short option on .pipe",
        code: 'const f = Flag.Boolean("check").pipe(Flag.withDefault(false));',
        errors: [{ messageId: "missingShort" }],
      },
      {
        name: "missing short option bare",
        code: 'const f = Flag.String("suite");',
        errors: [{ messageId: "missingShort" }],
      },
      {
        name: "missing short option with only long alias",
        code: 'const f = Flag.String("suite").pipe(Flag.withAlias("test-suite"));',
        errors: [{ messageId: "missingShort" }],
      },
      {
        name: "missing long option bare",
        code: 'const f = Flag.Boolean("c");',
        errors: [{ messageId: "missingLong" }],
      },
      {
        name: "missing long option with only short alias",
        code: 'const f = Flag.Boolean("c").pipe(Flag.withAlias("k"));',
        errors: [{ messageId: "missingLong" }],
      },
    ],
  },
);
