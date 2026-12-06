#!/usr/bin/env bun
/**
 * Check technical text for structural ASD-STE100 candidates.
 *
 * This helper does not check the official dictionary or prove compliance.
 *
 * Usage: ste-check-structure --mode <procedural|descriptive> [files...]
 */
import * as Script from "@universe/effect-bun/Script";
import { Argument, Command, Flag } from "effect/cli";
import { Console, Effect, FileSystem, Schema, Stdio, Stream } from "effect";
import type { Finding, Mode, NumberedLine } from "#ste-patterns";
import {
  blockLabel,
  conditionWord,
  descriptiveWordLimit,
  grammarRules,
  limits,
  listMarker,
  maxDescriptiveSentences,
  proceduralWordLimit,
  unbalancedDelimiter,
} from "#ste-patterns";
import {
  countView,
  parenthesisSpans,
  proseBlocks,
  protectedText,
  replaceSpans,
  sentences,
  sourceLines,
  splitProse,
  wordCount,
} from "#ste-rules";

export type { Mode } from "#ste-patterns";
export { limits } from "#ste-patterns";
export { sentences, sourceLines, wordCount } from "#ste-rules";

type LengthCheck = {
  readonly line: number;
  readonly text: string;
  readonly mode: Mode;
  readonly inner: boolean;
};

const lengthFindings = ({ line, text, mode, inner }: LengthCheck): readonly Finding[] => {
  const limit = mode === "procedural" ? proceduralWordLimit : descriptiveWordLimit;
  const rule = mode === "procedural" ? "5.1" : "6.3";
  const count = wordCount(text);
  const own: readonly Finding[] =
    count > limit
      ? [
          {
            line,
            rule,
            message: `${inner ? "Parenthetical text (8.5)" : "Sentence/list item"} estimated at ${String(count)} words; limit is ${String(limit)}.`,
            text,
          },
        ]
      : [];
  const view = countView(text);
  const nested = parenthesisSpans(view).flatMap(([start, end]) =>
    splitProse([[line, view.slice(start + 1, end - 1)]]).flatMap(([, sentence]) =>
      lengthFindings({ line, text: sentence, mode, inner: true }),
    ),
  );
  return [...own, ...nested];
};

const checkSentence = (line: number, text: string, mode: Mode): readonly Finding[] => {
  const grammar = protectedText(text).replaceAll("’", "'");
  const matchedRules: readonly Finding[] = grammarRules
    .filter(({ pattern }) => pattern.test(grammar))
    .map(({ rule, message }) => ({ line, rule, message, text }));
  const lowered = grammar.toLowerCase().trimStart();
  const conditionFinding: readonly Finding[] =
    mode === "procedural" &&
    conditionWord.test(lowered) &&
    !lowered.startsWith("if ") &&
    !lowered.startsWith("when ")
      ? [
          {
            line,
            rule: "5.4",
            message: "Review whether this condition must precede the command.",
            text,
          },
        ]
      : [];
  return [
    ...lengthFindings({ line, text, mode, inner: false }),
    ...matchedRules,
    ...conditionFinding,
  ];
};

const paragraphFindings = (lines: readonly NumberedLine[], mode: Mode): readonly Finding[] => {
  if (mode !== "descriptive") {
    return [];
  }
  return proseBlocks(lines).flatMap((paragraph): readonly Finding[] => {
    const [first] = paragraph;
    if (first === undefined) {
      return [];
    }
    const joined = paragraph.map(([, value]) => value.trim()).join(" ");
    if (paragraph.some(([, value]) => listMarker.test(value.trim()))) {
      return [
        {
          line: first[0],
          rule: "6.6",
          message:
            "Manual review: a paragraph with a list needs grammatical sentence counting; list fragments are not separate sentences.",
          text: joined,
        },
      ];
    }
    const count = sentences(paragraph).length;
    return count > maxDescriptiveSentences
      ? [
          {
            line: first[0],
            rule: "6.6",
            message: `Paragraph has approximately ${String(count)} sentences; limit is ${String(maxDescriptiveSentences)}.`,
            text: joined,
          },
        ]
      : [];
  });
};

const resolveBlockMode = (kind: string | undefined, fallback: Mode): Mode => {
  if (kind === undefined) {
    return fallback;
  }
  return kind.toUpperCase() === "NOTE" ? "descriptive" : "procedural";
};

const hasUnsupportedBlockSyntax = (block: readonly NumberedLine[], joined: string): boolean =>
  joined.includes("![") ||
  block.some(([, value]) => {
    const trimmed = value.trimStart();
    return trimmed.startsWith(">") || trimmed.startsWith("|");
  });

const checkBlockSentence = (line: number, sentence: string, mode: Mode): readonly Finding[] => {
  const view = protectedText(sentence);
  const remainder = replaceSpans(view, parenthesisSpans(view), () => "");
  return unbalancedDelimiter.test(remainder)
    ? [
        {
          line,
          rule: "manual",
          message: "Manual review: unbalanced delimiters or unsupported Markdown.",
          text: sentence,
        },
      ]
    : checkSentence(line, sentence, mode);
};

const checkBlock = (rawBlock: readonly NumberedLine[], mode: Mode): readonly Finding[] => {
  const [first, ...rest] = rawBlock;
  if (first === undefined) {
    return [];
  }
  const label = blockLabel.exec(first[1].trim());
  const blockMode = resolveBlockMode(label?.groups?.["kind"], mode);
  const block: readonly NumberedLine[] =
    label === null ? rawBlock : [[first[0], first[1].trim().slice(label[0].length)], ...rest];
  const joined = block.map(([, value]) => value.trim()).join(" ");
  if (hasUnsupportedBlockSyntax(block, joined)) {
    return [
      {
        line: first[0],
        rule: "manual",
        message: "Manual review: block quotes, tables and images are unsupported.",
        text: joined,
      },
    ];
  }
  return [
    ...paragraphFindings(block, blockMode),
    ...sentences(block).flatMap(([line, sentence]) =>
      checkBlockSentence(line, sentence, blockMode),
    ),
  ];
};

/**
 * Return all structural candidates for one source text.
 * @param text - Raw Markdown or plain text.
 * @param mode - Passage classification (`procedural` or `descriptive`).
 * @returns All structural candidates found in `text`.
 */
export const checkText = (text: string, mode: Mode): readonly Finding[] =>
  proseBlocks(sourceLines(text)).flatMap((block) => checkBlock(block, mode));

/** Tagged error raised when structural candidates are found, setting exit code 1. */
class CandidatesFound extends Schema.TaggedError<CandidatesFound>()("CandidatesFound", {
  count: Schema.Int,
}) {
  public override get message(): string {
    return `${String(this.count)} structural candidate(s) found.`;
  }
}

const formatRule = (rule: string): string =>
  rule.startsWith("GR-") || rule === "manual" ? rule : `R${rule}`;

const readSources = Effect.fn("readSources")(function* (files: readonly string[]) {
  if (files.length === 0) {
    const stdio = yield* Stdio.Stdio;
    const content = yield* stdio.stdin.pipe(Stream.decodeText(), Stream.mkString);
    return [["<stdin>", content] as const];
  }
  const fs = yield* FileSystem.FileSystem;
  return yield* Effect.forEach(files, (file) =>
    fs.readFileString(file).pipe(Effect.map((content) => [file, content] as const)),
  );
});

const command = Command.make(
  "ste-check-structure",
  {
    mode: Flag.Literals("mode", ["procedural", "descriptive"]).pipe(
      Flag.withDescription("Select the text type and its sentence limit"),
    ),
    files: Argument.variadic(Argument.String("files")).pipe(
      Argument.withDescription("Files to check (reads stdin when omitted)"),
    ),
  },
  Effect.fn(function* ({ mode, files }) {
    const sources = yield* readSources(files);
    const entries = sources.flatMap(([name, text]) =>
      checkText(text, mode).map((finding) => ({ name, finding })),
    );
    yield* Effect.forEach(
      entries,
      ({ name, finding }) =>
        Console.log(
          `${name}:${String(finding.line)}: ${formatRule(finding.rule)}: ${finding.message}\n  ${finding.text}`,
        ),
      { discard: true },
    );
    yield* Console.log(limits);
    if (entries.length > 0) {
      yield* Console.log(
        `${String(entries.length)} structural candidate(s). Do the manual dictionary check.`,
      );
      yield* Effect.fail(new CandidatesFound({ count: entries.length }));
    } else {
      yield* Console.log("No structural candidate found. Do the manual dictionary check.");
    }
  }),
).pipe(Command.withDescription(`Find structural ASD-STE100 candidates.\n\n${limits}`));

Script.main(import.meta, command);
