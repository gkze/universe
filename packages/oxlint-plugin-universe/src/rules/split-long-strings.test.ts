import { RuleTester } from "#RuleTester";
import rule from "#rules/split-long-strings";

const overDefaultWidth = "a".repeat(90);

new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } }).run(
  "split-long-strings",
  rule,
  {
    valid: [
      {
        name: "empty widened string",
        code: 'const empty: string = "";',
        options: [{ lineWidth: 20 }],
      },
      {
        name: "short widened string",
        code: 'const message: string = "short message";',
        options: [{ lineWidth: 50 }],
      },
      {
        name: "within default 100-column width",
        code: 'const message: string = "fits comfortably inside the default 100-column print width";',
      },
      {
        name: "unwidened const literal type is preserved",
        code: 'const token = "a very long string literal whose narrowed literal type must stay intact";',
        options: [{ lineWidth: 40 }],
      },
      {
        name: "untyped function return is preserved",
        code: 'const f = () => "a very long string literal returned without an explicit string type";',
        options: [{ lineWidth: 40 }],
      },
      {
        name: "declines fix when lineWidth is too narrow for even one character",
        code: 'const message: string = "alpha beta gamma";',
        options: [{ lineWidth: 10 }],
      },
      {
        name: "import specifier is never split",
        code: 'import { x } from "a-very-long-package-specifier-that-exceeds-the-configured-width";',
        options: [{ lineWidth: 40 }],
      },
      {
        name: "export-from specifier is never split",
        code: 'export { x } from "a-very-long-package-specifier-that-exceeds-the-configured-width";',
        options: [{ lineWidth: 40 }],
      },
      {
        name: "call argument is skipped even with string assertion",
        code: 'declare const consume: (s: string) => void; consume("a very long string literal" as string);',
        options: [{ lineWidth: 40 }],
      },
      {
        name: "array element is skipped even with string assertion",
        code: 'const items = ["a very long string literal inside an array element" as string];',
        options: [{ lineWidth: 40 }],
      },
      {
        name: "object property value is skipped even with string assertion",
        code: 'const obj = { text: "a very long string literal inside an object property" as string };',
        options: [{ lineWidth: 40 }],
      },
      {
        name: "already concatenated string is skipped",
        code: 'const message: string = ("a very long string literal" as string) + "suffix";',
        options: [{ lineWidth: 40 }],
      },
      {
        name: "const assertion is skipped",
        code: 'const literal = "a very long string literal with a const assertion" as const;',
        options: [{ lineWidth: 40 }],
      },
      {
        name: "satisfies expression is skipped",
        code: 'const literal = ("a very long string literal with satisfies" as string) satisfies string;',
        options: [{ lineWidth: 40 }],
      },
      {
        name: "directive prologue is skipped",
        code: '"use a very long directive prologue string literal that exceeds width";\nexport {};',
        options: [{ lineWidth: 40 }],
      },
      {
        name: "TypeScript literal type is skipped",
        code: 'type Token = "a very long string literal type alias that must not be split";',
        options: [{ lineWidth: 40 }],
      },
    ],
    invalid: [
      {
        name: "splits over default 100-column width without options",
        code: `const value: string = "${overDefaultWidth}";`,
        output: `const value: string = ("${"a".repeat(73)}" +\n  "${"a".repeat(17)}");`,
        errors: [{ messageId: "split" }],
      },
      {
        name: "splits over-width annotated const string at whitespace",
        code: 'const message: string = "alpha beta gamma delta epsilon";',
        options: [{ lineWidth: 45 }],
        output: 'const message: string = ("alpha beta" +\n  " gamma delta epsilon");',
        errors: [{ messageId: "split" }],
      },
      {
        name: "splits over-width string returned from typed arrow",
        code: 'const greet = (): string => "alpha beta gamma delta epsilon";',
        options: [{ lineWidth: 45 }],
        output: 'const greet = (): string => ("alpha beta" +\n  " gamma delta epsilon");',
        errors: [{ messageId: "split" }],
      },
      {
        name: "splits over-width string returned from typed block function",
        code: 'const greet = (): string => {\n  return "alpha beta gamma delta epsilon";\n};',
        options: [{ lineWidth: 35 }],
        output:
          'const greet = (): string => {\n  return ("alpha beta gamma" +\n    " delta epsilon");\n};',
        errors: [{ messageId: "split" }],
      },
      {
        name: "splits over-width string in explicit string assertion and reserves trailing width",
        code: 'const label = "alpha beta gamma delta epsilon zeta eta" as string;',
        options: [{ lineWidth: 45 }],
        output: 'const label = ("alpha beta gamma delta" +\n  " epsilon zeta eta") as string;',
        errors: [{ messageId: "split" }],
      },
      {
        name: "splits over-width string across three chunks",
        code: 'const text: string = "alpha beta gamma delta epsilon zeta eta theta iota";',
        options: [{ lineWidth: 40 }],
        output:
          'const text: string = ("alpha beta" +\n  " gamma delta epsilon zeta eta" +\n  " theta iota");',
        errors: [{ messageId: "split" }],
      },
      {
        name: "preserves escaped quotes and backslashes cleanly",
        code: String.raw`const raw: string = "quoted \"value\" with \\ slash and trailing words";`,
        options: [{ lineWidth: 50 }],
        output: [
          String.raw`const raw: string = ("quoted \"value\" with \\" +`,
          String.raw`  " slash and trailing words");`,
        ].join("\n"),
        errors: [{ messageId: "split" }],
      },
      {
        name: "preserves leading indentation inside nested blocks",
        code: 'if (ok) {\n  const text: string = "alpha beta gamma delta epsilon";\n  use(text);\n}',
        options: [{ lineWidth: 45 }],
        output:
          'if (ok) {\n  const text: string = ("alpha beta gamma" +\n    " delta epsilon");\n  use(text);\n}',
        errors: [{ messageId: "split" }],
      },
    ],
  },
);

new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } }).run(
  "split-long-strings (tsx)",
  rule,
  {
    valid: [
      {
        name: "JSX expression container is skipped",
        code: 'const view = <div title={"a very long string literal inside jsx" as string} />;',
        options: [{ lineWidth: 40 }],
      },
    ],
    invalid: [],
  },
);
