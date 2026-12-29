/**
 * Pure ASD-STE100 text views, word counting, and line/sentence splitting.
 */
import type { NumberedLine, Span } from "#ste-patterns";
import {
  inlineCode,
  listMarker,
  markdownLink,
  maskPatterns,
  measurement,
  numberReference,
  pluralSuffix,
  quotedText,
  sentenceEnd,
  thousandsGroup,
  wordPattern,
} from "#ste-patterns";

const fenceMarkerLength = 3;
const lastItem = -1;
const parenToken = /[()]/gu;

const fold = <Item, Acc>(
  items: readonly Item[],
  initial: Acc,
  step: (acc: Acc, item: Item, index: number) => Acc,
): Acc => {
  let acc = initial;
  for (const [index, item] of items.entries()) {
    acc = step(acc, item, index);
  }
  return acc;
};

const foldRight = <Item, Acc>(
  items: readonly Item[],
  initial: Acc,
  step: (acc: Acc, item: Item) => Acc,
): Acc => fold(items.toReversed(), initial, (acc, item) => step(acc, item));

const visibleText = (text: string): string =>
  text.replaceAll(markdownLink, "$<label>").replaceAll("`", "");

/**
 * Grammar view: immutable quotes and inline code excluded, parentheses
 * retained.
 * @param text - Raw sentence text.
 * @returns Text suitable for grammar regex checks.
 */
export const protectedText = (text: string): string =>
  text
    .replaceAll(markdownLink, "$<label>")
    .replaceAll(quotedText, " TOKEN ")
    .replaceAll(inlineCode, " TOKEN ");

/**
 * Word-counting view: link labels and inline-code text retained, quotes
 * collapsed.
 * @param text - Raw sentence text.
 * @returns Text suitable for STE word counting.
 */
export const countView = (text: string): string =>
  visibleText(text).replaceAll(quotedText, " TOKEN ");

type ParenState = {
  readonly depth: number;
  readonly start: number;
  readonly spans: readonly Span[];
};

const stepParen = (state: ParenState, match: RegExpExecArray): ParenState => {
  if (match[0] === "(") {
    return {
      depth: state.depth + 1,
      spans: state.spans,
      start: state.depth === 0 ? match.index : state.start,
    };
  }
  if (state.depth === 0) {
    return state;
  }
  const nextDepth = state.depth - 1;
  return {
    depth: nextDepth,
    spans: nextDepth === 0 ? [...state.spans, [state.start, match.index + 1]] : state.spans,
    start: state.start,
  };
};

/**
 * Find balanced top-level parenthesis spans in `text`.
 * @param text - Input text to scan.
 * @returns Half-open `[start, end)` spans of outermost balanced parentheses.
 */
export const parenthesisSpans = (text: string): readonly Span[] =>
  fold<RegExpExecArray, ParenState>(
    [...text.matchAll(parenToken)],
    { depth: 0, spans: [], start: 0 },
    stepParen,
  ).spans;

/**
 * Replace half-open spans from right to left so indices stay valid.
 * @param text - Source string.
 * @param spans - Non-overlapping half-open spans in ascending order.
 * @param replacement - Replacement string factory for each span.
 * @returns Updated string.
 */
export const replaceSpans = (
  text: string,
  spans: readonly Span[],
  replacement: (span: Span) => string,
): string =>
  foldRight(
    spans,
    text,
    (current, span) => `${current.slice(0, span[0])}${replacement(span)}${current.slice(span[1])}`,
  );

/**
 * Estimate words with explicit Rules 8.5/8.6 exceptions, not font semantics.
 * @param text - A sentence or list item.
 * @returns The estimated STE word count.
 */
export const wordCount = (text: string): number => {
  const stripped = countView(text).replaceAll(pluralSuffix, "");
  const withoutParens = replaceSpans(stripped, parenthesisSpans(stripped), () => " TOKEN ");
  const normalized = withoutParens
    .replaceAll(measurement, " TOKEN ")
    .replaceAll(numberReference, " TOKEN ")
    .replaceAll(thousandsGroup, " TOKEN ");
  return [...normalized.matchAll(wordPattern)].length;
};

type SourceState =
  | { readonly _tag: "Normal" }
  | { readonly _tag: "Frontmatter" }
  | { readonly _tag: "Fence"; readonly marker: string };

type SourceStep = {
  readonly line: NumberedLine | undefined;
  readonly state: SourceState;
};

type SourceAcc = {
  readonly lines: readonly NumberedLine[];
  readonly state: SourceState;
};

const isFenceLine = (stripped: string): boolean =>
  stripped.startsWith("```") || stripped.startsWith("~~~");

const stepFence = (
  state: Extract<SourceState, { readonly _tag: "Fence" }>,
  lineNumber: number,
  stripped: string,
): SourceStep =>
  stripped.startsWith(state.marker)
    ? { line: [lineNumber, ""], state: { _tag: "Normal" } }
    : { line: undefined, state };

const stepNormal = (state: SourceState, lineNumber: number, rawLine: string): SourceStep => {
  const stripped = rawLine.trim();
  if (lineNumber === 1 && stripped === "---") {
    return { line: undefined, state: { _tag: "Frontmatter" } };
  }
  if (isFenceLine(stripped)) {
    return {
      line: [lineNumber, ""],
      state: { _tag: "Fence", marker: stripped.slice(0, fenceMarkerLength) },
    };
  }
  return { line: [lineNumber, rawLine], state };
};

const stepSourceLine = (state: SourceState, lineNumber: number, rawLine: string): SourceStep => {
  const stripped = rawLine.trim();
  if (state._tag === "Frontmatter") {
    return { line: undefined, state: stripped === "---" ? { _tag: "Normal" } : state };
  }
  if (state._tag === "Fence") {
    return stepFence(state, lineNumber, stripped);
  }
  return stepNormal(state, lineNumber, rawLine);
};

/**
 * Remove YAML frontmatter and fenced code blocks, preserving 1-based line
 * numbers.
 * @param text - Raw Markdown or plain text.
 * @returns Remaining source lines with 1-based line numbers.
 */
export const sourceLines = (text: string): readonly NumberedLine[] =>
  fold<string, SourceAcc>(
    text.split(/\r?\n/u),
    { lines: [], state: { _tag: "Normal" } },
    (acc, rawLine, index) => {
      const next = stepSourceLine(acc.state, index + 1, rawLine);
      return {
        lines: next.line === undefined ? acc.lines : [...acc.lines, next.line],
        state: next.state,
      };
    },
  ).lines;

const isBlockBreak = (value: string): boolean =>
  value.trim() === "" || value.trimStart().startsWith("#");

type BlockAccumulator = {
  readonly blocks: readonly (readonly NumberedLine[])[];
  readonly current: readonly NumberedLine[];
};

/**
 * Group lines into blocks delimited by blank lines and Markdown headings.
 * @param lines - Filtered source lines.
 * @returns Contiguous non-empty prose blocks.
 */
export const proseBlocks = (
  lines: readonly NumberedLine[],
): readonly (readonly NumberedLine[])[] => {
  const { blocks, current } = fold<NumberedLine, BlockAccumulator>(
    lines,
    { blocks: [], current: [] },
    (acc, entry) => {
      if (!isBlockBreak(entry[1])) {
        return { blocks: acc.blocks, current: [...acc.current, entry] };
      }
      return acc.current.length > 0 ? { blocks: [...acc.blocks, acc.current], current: [] } : acc;
    },
  );
  return current.length > 0 ? [...blocks, current] : blocks;
};

const buildMask = (text: string): string => {
  const masked = fold(maskPatterns, text, (current, pattern) =>
    current.replaceAll(pattern, (match) => "x".repeat(match.length)),
  );
  return replaceSpans(masked, parenthesisSpans(masked), ([start, end]) => "x".repeat(end - start));
};

/**
 * Join soft-wrapped prose lines and split into sentences while preserving start
 * line numbers.
 * @param lines - Consecutive prose lines.
 * @returns Sentence candidates paired with their starting line number.
 */
export const splitProse = (lines: readonly NumberedLine[]): readonly NumberedLine[] => {
  if (lines.length === 0) {
    return [];
  }
  const text = lines.map(([, value]) => value.trim()).join(" ");
  const locations = lines.flatMap(([lineNumber, value]) =>
    Array.from({ length: value.trim().length + 1 }, () => lineNumber),
  );
  const boundaries = [...buildMask(text).matchAll(sentenceEnd)].map(
    (match) => match.index + match[0].length,
  );
  const starts = [0, ...boundaries];
  const ends = [...boundaries, text.length];
  return starts.flatMap((start, idx): readonly NumberedLine[] => {
    const candidate = text.slice(start, ends[idx]).trim();
    const location = locations[start];
    return candidate.length > 0 && location !== undefined ? [[location, candidate]] : [];
  });
};

const splitBlockSentences = (block: readonly NumberedLine[]): readonly NumberedLine[] =>
  fold(
    block,
    [[]] as readonly (readonly NumberedLine[])[],
    (runs, [lineNumber, raw]): readonly (readonly NumberedLine[])[] => {
      const trimmed = raw.trim();
      const marker = listMarker.exec(trimmed);
      if (marker !== null) {
        return [...runs, [[lineNumber, trimmed.slice(marker[0].length)]]];
      }
      const current = runs.at(lastItem) ?? [];
      return [...runs.slice(0, lastItem), [...current, [lineNumber, trimmed]]];
    },
  ).flatMap((run) => splitProse(run));

/**
 * Split source lines into sentence and list-item candidates.
 * @param lines - Filtered source lines from {@link sourceLines}.
 * @returns Sentence/list-item candidates with their starting line number.
 */
export const sentences = (lines: readonly NumberedLine[]): readonly NumberedLine[] =>
  proseBlocks(lines).flatMap((block) => splitBlockSentences(block));
