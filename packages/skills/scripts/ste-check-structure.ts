#!/usr/bin/env node
/**
 * Check technical text for structural ASD-STE100 candidates.
 *
 * This helper does not check the official dictionary or prove compliance.
 *
 * Usage: ste-check-structure --mode <procedural|descriptive> [files...]
 */
import type { Finding, Mode, NumberedLine } from "#ste-patterns";
import {
  MODES,
  blockLabel,
  conditionWord,
  grammarRules,
  isMode,
  limits,
  listMarker,
  maxDescriptiveSentences,
  modeSentenceLimit,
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
import { readFile, realpath } from "node:fs/promises";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import process from "node:process";
import { text as streamText } from "node:stream/consumers";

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
  const { limit, rule } = modeSentenceLimit[mode];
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

type NamedFinding = { readonly finding: Finding; readonly name: string };
type CliParseResult =
  | { readonly _tag: "Help" }
  | { readonly _tag: "Run"; readonly files: readonly string[]; readonly mode: Mode }
  | { readonly _tag: "UsageError"; readonly message: string };

const usageText = [
  "Usage: ste-check-structure --mode <procedural|descriptive> [files...]",
  "Find structural ASD-STE100 candidates.",
  "  --mode <procedural|descriptive>  Select the text type and its sentence limit",
  "  -h, --help                       Show this help message",
  "",
  limits,
].join("\n");

const formatRule = (rule: string): string =>
  rule.startsWith("GR-") || rule === "manual" ? rule : `R${rule}`;

const formatFindings = (entries: readonly NamedFinding[]): readonly string[] => [
  ...entries.map(
    ({ name, finding }) =>
      `${name}:${String(finding.line)}: ${formatRule(finding.rule)}: ${finding.message}\n  ${finding.text}`,
  ),
  limits,
  entries.length > 0
    ? `${String(entries.length)} structural candidate(s). Do the manual dictionary check.`
    : "No structural candidate found. Do the manual dictionary check.",
];

const parseCliArgs = (argv: readonly string[]): CliParseResult => {
  try {
    const { positionals, values } = parseArgs({
      allowPositionals: true,
      args: [...argv],
      options: { help: { short: "h", type: "boolean" }, mode: { type: "string" } },
      strict: true,
    });
    if (values.help === true) {
      return { _tag: "Help" };
    }
    const rawMode = values.mode;
    if (rawMode === undefined || !isMode(rawMode)) {
      return { _tag: "UsageError", message: `--mode must be one of: ${MODES.join(", ")}` };
    }
    return { _tag: "Run", files: positionals, mode: rawMode };
  } catch (error) {
    return { _tag: "UsageError", message: error instanceof Error ? error.message : String(error) };
  }
};

const readSources = async (
  files: readonly string[],
): Promise<readonly (readonly [string, string])[]> =>
  files.length === 0
    ? [["<stdin>", await streamText(process.stdin)]]
    : Promise.all(files.map(async (file) => [file, await readFile(file, "utf8")] as const));

const runCheck = async (files: readonly string[], mode: Mode): Promise<number> => {
  try {
    const sources = await readSources(files);
    const entries: readonly NamedFinding[] = sources.flatMap(([name, content]) =>
      checkText(content, mode).map((finding) => ({ finding, name })),
    );
    process.stdout.write(`${formatFindings(entries).join("\n")}\n`);
    return entries.length > 0 ? 1 : 0;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    process.stderr.write(`ste-check-structure: ${detail}\n`);
    return 1;
  }
};

const runCli = async (argv: readonly string[]): Promise<number> => {
  const parsed = parseCliArgs(argv);
  if (parsed._tag === "Help") {
    process.stdout.write(`${usageText}\n`);
    return 0;
  }
  if (parsed._tag === "UsageError") {
    process.stderr.write(`ste-check-structure: ${parsed.message}\n`);
    return 1;
  }
  const exitCode = await runCheck(parsed.files, parsed.mode);
  return exitCode;
};

const isMainModule = async (): Promise<boolean> => {
  const [, entry] = process.argv;
  try {
    return entry !== undefined && import.meta.url === pathToFileURL(await realpath(entry)).href;
  } catch {
    return false;
  }
};

if (await isMainModule()) {
  const ARG_START = 2;
  process.exitCode = await runCli(process.argv.slice(ARG_START));
}
