/**
 * Format optional module documentation without rewriting declaration JSDoc.
 */
import { Array as Arr, Function, Option, pipe } from "effect";
import type { Comment, ESTree, SourceCode } from "@oxlint/plugins";
import { defineRule } from "@oxlint/plugins";

const fileTag = /(?:^|\n)\s*\*\s*@(?:file|fileoverview|overview|module|packageDocumentation)\b/u;
const directive = /^\*\s*(?:\*\s*)?@(?:jsx\w*|ts-\S+|flow|noflow)\b/u;
const notice =
  /@(?:license|copyright|preserve)\b|\bSPDX-License-Identifier:|^\s*\*?\s*Copyright\b/imu;

const isDocumentation = ({ type, value }: Comment) =>
  type === "Block" && /^\*\s/u.test(value) && !directive.test(value) && !notice.test(value);

// A leading doc directly attached to a declaration may describe that symbol.
// In files without imports, a blank line or a file tag disambiguates it.
const header = (source: SourceCode, program: ESTree.Program) => {
  const [first] = program.body;
  return pipe(
    first ? source.getCommentsBefore(first) : source.getAllComments(),
    Arr.findFirst(isDocumentation),
    Option.filter(
      (comment) =>
        !first ||
        first.type === "ImportDeclaration" ||
        fileTag.test(comment.value) ||
        /^[ \t]*\r?\n[ \t]*\r?\n/u.test(source.text.slice(comment.end, first.start)),
    ),
  );
};

// Strip only the margin. Keep Markdown indentation, blank paragraphs and
// explicit line breaks, including two trailing spaces on a content line.
const bodyLine = (line: string, index: number) => {
  const content = index === 0 ? line.trimStart() : line.replace(/^[ \t]*\*(?!\*) ?/u, "");
  return content.trim() === "" ? " *" : ` * ${content}`;
};

const formatBlock = (comment: Comment, newline: string) => {
  const body = comment.value.slice(1).replace(/(?:\r?\n)?[ \t]*$/u, "");
  const lines = body.split(/\r?\n/u).map((line, index) => bodyLine(line, index));
  const content = /^[ \t]*\r?\n/u.test(body) ? lines.slice(1) : lines;
  return ["/**", ...content, " */"].join(newline);
};

const replacement = (source: SourceCode, comment: Comment) => {
  const newline = source.text.includes("\r\n") ? "\r\n" : "\n";
  const prefix = source.text.slice(comment.start - comment.loc.start.column, comment.start);
  const start = comment.start - (prefix.length - prefix.trimEnd().length);
  const after = /^[ \t]*/u.exec(source.text.slice(comment.end))?.[0] ?? "";
  const end = comment.end + after.length;
  const before = prefix.trim() === "" ? "" : newline;
  const suffix =
    end === source.text.length || /^[\r\n]/u.test(source.text.slice(end)) ? "" : newline;
  const fixed = before + formatBlock(comment, newline) + suffix;
  return fixed === source.text.slice(start, end)
    ? Option.none()
    : Option.some({ comment, start, end, fixed });
};

export default defineRule({
  meta: {
    type: "layout",
    docs: { description: "Use standalone delimiters and aligned stars in module JSDoc" },
    fixable: "code",
    messages: { style: "Put module JSDoc delimiters on their own lines and align the stars." },
    schema: [],
  },
  createOnce: (context) => ({
    Program: (program) => {
      const source = context.sourceCode;
      pipe(
        header(source, program),
        Option.flatMap((comment) => replacement(source, comment)),
        Option.match({
          onNone: Function.constVoid,
          onSome: ({ comment, start, end, fixed }) => {
            context.report({
              loc: comment.loc,
              messageId: "style",
              fix: (fixer) => fixer.replaceTextRange([start, end], fixed),
            });
          },
        }),
      );
    },
  }),
});
