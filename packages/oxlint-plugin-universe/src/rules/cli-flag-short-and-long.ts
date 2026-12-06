import { Array as Arr, Function, Option, pipe } from "effect";
import type { ESTree } from "@oxlint/plugins";
import { defineRule } from "@oxlint/plugins";

// Effect CLI (`effect/cli`) Flag constructors whose first argument is the
// primary option name. Match both PascalCase (Effect 4) and lowercase forms.
const flagConstructors = new Set([
  "boolean",
  "choicewithvalue",
  "date",
  "directory",
  "file",
  "fileparse",
  "fileschema",
  "filetext",
  "finite",
  "int",
  "integer",
  "float",
  "keyvaluepair",
  "literals",
  "path",
  "redacted",
  "string",
]);

const minLongLength = 2;

const isIdentifier = (node: ESTree.Node | null | undefined, name: string): boolean =>
  node?.type === "Identifier" && node.name === name;

const stringLiteralValue = (node: ESTree.Node | null | undefined): Option.Option<string> =>
  node?.type === "Literal" && typeof node.value === "string"
    ? Option.some(node.value)
    : Option.none();

const isFlagMember = (callee: ESTree.Expression | ESTree.Super): Option.Option<string> =>
  callee.type === "MemberExpression" &&
  !callee.computed &&
  isIdentifier(callee.object, "Flag") &&
  callee.property.type === "Identifier"
    ? Option.some(callee.property.name)
    : Option.none();

const isWithAliasCall = (node: ESTree.Node): Option.Option<ESTree.CallExpression> =>
  node.type === "CallExpression" &&
  Option.isSome(Option.filter(isFlagMember(node.callee), (member) => member === "withAlias"))
    ? Option.some(node)
    : Option.none();

const extractAliasFromArg = (node: ESTree.Node): Option.Option<string> =>
  pipe(
    isWithAliasCall(node),
    Option.flatMap((call) => {
      // Data-last (`Flag.withAlias("c")`) passes 1 arg; data-first passes 2.
      const arg = call.arguments.length === 1 ? call.arguments[0] : call.arguments[1];
      return stringLiteralValue(arg);
    }),
  );

type ParentStep = {
  readonly aliases: readonly string[];
  readonly next: ESTree.Node;
};

const matchMethodPipe = (node: ESTree.Node, parent: ESTree.Node): Option.Option<ParentStep> =>
  parent.type === "MemberExpression" &&
  !parent.computed &&
  parent.object === node &&
  isIdentifier(parent.property, "pipe") &&
  parent.parent?.type === "CallExpression" &&
  parent.parent.callee === parent
    ? Option.some({
        aliases: Arr.getSomes(parent.parent.arguments.map((arg) => extractAliasFromArg(arg))),
        next: parent.parent,
      })
    : Option.none();

const matchFunctionPipe = (node: ESTree.Node, parent: ESTree.Node): Option.Option<ParentStep> =>
  parent.type === "CallExpression" &&
  isIdentifier(parent.callee, "pipe") &&
  parent.arguments[0] === node
    ? Option.some({
        aliases: Arr.getSomes(parent.arguments.slice(1).map((arg) => extractAliasFromArg(arg))),
        next: parent,
      })
    : Option.none();

const matchDataFirstFlagCombinator = (
  node: ESTree.Node,
  parent: ESTree.Node,
): Option.Option<ParentStep> => {
  if (parent.type !== "CallExpression" || parent.arguments[0] !== node) {
    return Option.none();
  }
  return pipe(
    isFlagMember(parent.callee),
    Option.map((member) => ({
      aliases:
        member === "withAlias"
          ? Option.match(stringLiteralValue(parent.arguments[1]), {
              onNone: () => [],
              onSome: (alias) => [alias],
            })
          : [],
      next: parent,
    })),
  );
};

const collectAliases = (node: ESTree.Node): readonly string[] => {
  const { parent } = node;
  if (parent === undefined || parent === null) {
    return [];
  }
  const step = pipe(
    matchMethodPipe(node, parent),
    Option.orElse(() => matchFunctionPipe(node, parent)),
    Option.orElse(() => matchDataFirstFlagCombinator(node, parent)),
  );
  return Option.match(step, {
    onNone: () => [],
    onSome: ({ aliases, next }) => [...aliases, ...collectAliases(next)],
  });
};

type Violation = {
  readonly messageId: "missingShort" | "missingLong";
  readonly name: string;
};

const checkFlagCall = (node: ESTree.CallExpression): Option.Option<Violation> =>
  pipe(
    isFlagMember(node.callee),
    Option.filter((member) => flagConstructors.has(member.toLowerCase())),
    Option.flatMap(() => stringLiteralValue(node.arguments[0])),
    Option.flatMap((primary) => {
      const names = [primary, ...collectAliases(node)];
      const hasShort = names.some((flagName) => flagName.length === 1);
      const hasLong = names.some((flagName) => flagName.length >= minLongLength);
      if (!hasShort) {
        return Option.some<Violation>({ messageId: "missingShort", name: primary });
      }
      if (!hasLong) {
        return Option.some<Violation>({ messageId: "missingLong", name: primary });
      }
      return Option.none();
    }),
  );

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Require every effect/cli Flag to declare both a short and a long option",
    },
    messages: {
      missingShort:
        "Flag '{{name}}' must declare a short single-character option via Flag.withAlias.",
      missingLong: "Flag '{{name}}' must declare a long multi-character option.",
    },
    schema: [],
  },
  createOnce: (context) => ({
    CallExpression: (node: ESTree.CallExpression) => {
      Option.match(checkFlagCall(node), {
        onNone: Function.constVoid,
        onSome: ({ messageId, name }) => {
          context.report({
            node,
            messageId,
            data: { name },
          });
        },
      });
    },
  }),
});
