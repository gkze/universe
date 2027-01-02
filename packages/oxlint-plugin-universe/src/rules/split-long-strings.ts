/**
 * Split over-width, provably widened string literals into concatenated lines
 * only when concatenation preserves types and runtime behavior.
 */
import type { Context, ESTree, RuleOptionsSchema } from "@oxlint/plugins";
import { Option, Schema, pipe } from "effect";
import { defineRule } from "@oxlint/plugins";

// Matches oxfmt's default 100-column print width.
const defaultLineWidth = 100;
const indentText = "  ";
const minimumChunkRatio = 0.6;
const notFoundIndex = -1;
const operatorSuffixWidth = 2;
const minimumChunks = 2;

const PositiveInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

const LineWidthOptions = Schema.Struct({
  lineWidth: Schema.optionalKey(PositiveInt),
});

const decodeLineWidth = Schema.decodeUnknownOption(LineWidthOptions, {
  onExcessProperty: "error",
});

const lineWidthSchema: RuleOptionsSchema = [
  {
    $schema: "http://json-schema.org/draft-07/schema#",
    additionalProperties: false,
    properties: { lineWidth: { minimum: 1, type: "integer" } },
    type: "object",
  },
];

const getLineWidth = (options: Context["options"]): number =>
  pipe(
    decodeLineWidth(options[0] ?? {}),
    Option.flatMap((decoded) => Option.fromNullishOr(decoded.lineWidth)),
    Option.getOrElse(() => defaultLineWidth),
  );

type FunctionNode = ESTree.ArrowFunctionExpression | ESTree.Function;

const functionNodeTypes: ReadonlySet<ESTree.Node["type"]> = new Set([
  "ArrowFunctionExpression",
  "FunctionDeclaration",
  "FunctionExpression",
  "TSDeclareFunction",
  "TSEmptyBodyFunctionExpression",
]);

const isFunctionNode = (node: ESTree.Node): node is FunctionNode =>
  functionNodeTypes.has(node.type);

const forbiddenContainerTypes: ReadonlySet<ESTree.Node["type"]> = new Set([
  "AccessorProperty",
  "ArrayExpression",
  "CallExpression",
  "ImportExpression",
  "JSXAttribute",
  "JSXElement",
  "JSXExpressionContainer",
  "JSXFragment",
  "MemberExpression",
  "NewExpression",
  "Property",
  "PropertyDefinition",
  "TSLiteralType",
  "TSSatisfiesExpression",
]);

const moduleSourceParentTypes: ReadonlySet<ESTree.Node["type"]> = new Set([
  "ExportAllDeclaration",
  "ExportNamedDeclaration",
  "ImportDeclaration",
  "ImportExpression",
]);

const hasExactStringAnnotation = (
  annotation: ESTree.TSTypeAnnotation | null | undefined,
): boolean => annotation?.typeAnnotation.type === "TSStringKeyword";

const isExactStringInitializer = (node: ESTree.StringLiteral): boolean => {
  const { parent } = node;
  return (
    parent.type === "VariableDeclarator" &&
    parent.init === node &&
    parent.id.type === "Identifier" &&
    hasExactStringAnnotation(parent.id.typeAnnotation)
  );
};

const enclosingFunction = (start: ESTree.Node | null): Option.Option<FunctionNode> => {
  let current = start;
  while (current !== null) {
    if (isFunctionNode(current)) return Option.some(current);
    current = current.parent;
  }
  return Option.none();
};

const isExactStringReturn = (node: ESTree.StringLiteral): boolean => {
  const { parent } = node;
  if (parent.type === "ArrowFunctionExpression" && parent.body === node)
    return hasExactStringAnnotation(parent.returnType);
  if (parent.type !== "ReturnStatement" || parent.argument !== node) return false;
  return pipe(
    enclosingFunction(parent.parent),
    Option.exists((fn) => hasExactStringAnnotation(fn.returnType)),
  );
};

const isExactStringAssertion = (node: ESTree.StringLiteral): boolean => {
  const { parent } = node;
  return (
    (parent.type === "TSAsExpression" || parent.type === "TSTypeAssertion") &&
    parent.expression === node &&
    parent.typeAnnotation.type === "TSStringKeyword"
  );
};

const isProvablyWidenedString = (node: ESTree.StringLiteral): boolean =>
  isExactStringInitializer(node) || isExactStringReturn(node) || isExactStringAssertion(node);

const isConstAssertion = (node: ESTree.Node): boolean =>
  (node.type === "TSAsExpression" || node.type === "TSTypeAssertion") &&
  node.typeAnnotation.type === "TSTypeReference" &&
  node.typeAnnotation.typeName.type === "Identifier" &&
  node.typeAnnotation.typeName.name === "const";

const isModuleSpecifier = (node: ESTree.StringLiteral): boolean => {
  const { parent } = node;
  if (moduleSourceParentTypes.has(parent.type) && "source" in parent) return parent.source === node;
  return parent.type === "TSExternalModuleReference" && parent.expression === node;
};

const isForbiddenContainer = (node: ESTree.Node): boolean =>
  forbiddenContainerTypes.has(node.type) ||
  (node.type === "BinaryExpression" && node.operator === "+") ||
  (node.type === "ExpressionStatement" &&
    node.directive !== null &&
    node.directive !== undefined) ||
  isConstAssertion(node);

const hasForbiddenContext = (node: ESTree.StringLiteral): boolean => {
  if (isModuleSpecifier(node)) return true;
  let current: ESTree.Node | null = node.parent;
  while (current !== null) {
    if (isForbiddenContainer(current)) return true;
    if (isFunctionNode(current)) return false;
    current = current.parent;
  }
  return false;
};

const quoteString = (value: string): string => JSON.stringify(value);

const findPreferredChunkEnd = (value: string, start: number, end: number): number => {
  const minimumEnd = start + Math.max(1, Math.floor((end - start) * minimumChunkRatio));
  for (let index = end - 1; index > minimumEnd; index -= 1)
    if (/\s/u.test(value[index] ?? "")) return index;
  return end;
};

const nextChunk = (
  value: string,
  start: number,
  maxLiteralWidth: number,
): Option.Option<string> => {
  let end = start + 1;
  if (quoteString(value.slice(start, end)).length > maxLiteralWidth) return Option.none();
  let bestEnd = end;
  while (end <= value.length) {
    if (quoteString(value.slice(start, end)).length > maxLiteralWidth) break;
    bestEnd = end;
    end += 1;
  }
  const chunkEnd =
    bestEnd === value.length ? bestEnd : findPreferredChunkEnd(value, start, bestEnd);
  return Option.some(value.slice(start, chunkEnd));
};

const splitValue = (
  value: string,
  firstLiteralWidth: number,
  continuationLiteralWidth: number,
): Option.Option<readonly string[]> => {
  const chunks: string[] = [];
  let start = 0;
  let maxLiteralWidth = firstLiteralWidth;
  while (start < value.length) {
    const chunk = nextChunk(value, start, maxLiteralWidth);
    if (Option.isNone(chunk)) return Option.none();
    chunks.push(chunk.value);
    start += chunk.value.length;
    maxLiteralWidth = continuationLiteralWidth;
  }
  return Option.some(chunks);
};

const lineIndent = (text: string, lineStart: number): string =>
  /^[\t ]*/u.exec(text.slice(lineStart))?.[0] ?? "";

const formatChunks = (chunks: readonly string[], continuationIndent: string): string => {
  const lines = chunks.map((chunk, index) => {
    const prefix = index === 0 ? "" : continuationIndent;
    const suffix = index === chunks.length - 1 ? "" : " +";
    return `${prefix}${quoteString(chunk)}${suffix}`;
  });
  return `(${lines.join("\n")})`;
};

const replacement = (
  text: string,
  node: ESTree.StringLiteral,
  lineWidth: number,
): Option.Option<string> => {
  const lineStart = text.lastIndexOf("\n", node.start - 1) + 1;
  if (node.value.length === 0 || node.end - lineStart <= lineWidth) return Option.none();
  const nextLineStart = text.indexOf("\n", node.end);
  const lineEnd = nextLineStart === notFoundIndex ? text.length : nextLineStart;
  const continuationIndent = `${lineIndent(text, lineStart)}${indentText}`;
  const firstLiteralWidth = Math.max(
    1,
    lineWidth - (node.start - lineStart + 1) - operatorSuffixWidth,
  );
  const trailingWidth = lineEnd - node.end;
  const continuationDecorationWidth = Math.max(operatorSuffixWidth, trailingWidth + 1);
  const continuationLiteralWidth = Math.max(
    1,
    lineWidth - continuationIndent.length - continuationDecorationWidth,
  );
  return pipe(
    splitValue(node.value, firstLiteralWidth, continuationLiteralWidth),
    Option.filter((chunks) => chunks.length >= minimumChunks),
    Option.map((chunks) => formatChunks(chunks, continuationIndent)),
  );
};

export default defineRule({
  meta: {
    type: "suggestion",
    docs: { description: "Split long, provably widened string literals." },
    fixable: "code",
    schema: lineWidthSchema,
    messages: {
      split: "Split long string literal across lines.",
    },
  },
  create: (context) => {
    const lineWidth = getLineWidth(context.options);
    return {
      Literal: (node) => {
        if (
          typeof node.value !== "string" ||
          !isProvablyWidenedString(node) ||
          hasForbiddenContext(node)
        )
          return;
        const fixed = replacement(context.sourceCode.text, node, lineWidth);
        if (Option.isSome(fixed))
          context.report({
            node,
            messageId: "split",
            fix: (fixer) => fixer.replaceText(node, fixed.value),
          });
      },
    };
  },
});
