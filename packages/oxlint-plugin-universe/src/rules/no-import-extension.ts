import { Option, pipe } from "effect";
import type { ESTree } from "@oxlint/plugins";
import { defineRule } from "@oxlint/plugins";

// A `#` subpath import names a module without its extension: the package's
// `"imports"` map adds it (`"#*": "./src/*.ts"`), so Node, Bun and TypeScript
// all resolve `#foo` to `./src/foo.ts`.
const extension = /\.[cm]?[jt]sx?$/u;

/** A node that names the module it imports or re-exports. */
type Importing =
  | ESTree.ImportDeclaration
  | ESTree.ExportNamedDeclaration
  | ESTree.ExportAllDeclaration
  | ESTree.ImportExpression;

/**
 * The `#` specifier a node names with an extension, and where it is written.
 * @param node - An import or re-export.
 * @returns The specifier and its literal, when the rule applies.
 */
const violation = (node: Importing) =>
  pipe(
    Option.fromNullishOr(node.source),
    Option.flatMap((literal) =>
      literal.type === "Literal" && typeof literal.value === "string"
        ? Option.some({ literal, specifier: literal.value })
        : Option.none(),
    ),
    Option.filter(({ specifier }) => specifier.startsWith("#") && extension.test(specifier)),
  );

export default defineRule({
  meta: {
    type: "problem",
    docs: { description: "Disallow file extensions in `#` subpath imports" },
    fixable: "code",
    messages: { extension: "Import '{{specifier}}' without its extension." },
    schema: [],
  },
  createOnce: (context) => ({
    "ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration, ImportExpression": (
      node: Importing,
    ) => {
      Option.map(violation(node), ({ literal, specifier }) => {
        context.report({
          node: literal,
          messageId: "extension",
          data: { specifier },
          fix: (fixer) =>
            fixer.replaceTextRange(
              [literal.start + 1, literal.end - 1],
              specifier.replace(extension, ""),
            ),
        });
      });
    },
  }),
});
