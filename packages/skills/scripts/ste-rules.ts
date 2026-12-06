/** Pure ASD-STE100 text views, word counting, and line/sentence splitting. */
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

const visibleText = (text: string): string =>
  text.replaceAll(markdownLink, "$<label>").replaceAll("`", "");

/**
 * Grammar view: immutable quotes and inline code excluded, parentheses retained.
 * @param text - Raw sentence text.
 * @returns Text suitable for grammar regex checks.
 */
export const protectedText = (text: string): string =>
  text
    .replaceAll(markdownLink, "$<label>")
    .replaceAll(quotedText, " TOKEN ")
    .replaceAll(inlineCode, " TOKEN ");

/**
 * Word-counting view: link labels and inline-code text retained, quotes collapsed.
 * @param text - Raw sentence text.
 * @returns Text suitable for STE word counting.
 */
export const countView = (text: string): string =>
  visibleText(text).replaceAll(quotedText, " TOKEN ");

const closeParen = (spans: Span[], depth: number, span: Span): number => {
  if (depth === 0) {
    return 0;
  }
  const nextDepth = depth - 1;
  if (nextDepth === 0) {
    spans.push(span);
  }
  return nextDepth;
};

/**
 * Find balanced top-level parenthesis spans in `text`.
 * @param text - Input text to scan.
 * @returns Half-open `[start, end)` spans of outermost balanced parentheses.
 */
export const parenthesisSpans = (text: string): readonly Span[] => {
  const spans: Span[] = [];
  let depth = 0;
  let start = 0;
  for (const { 0: token, index } of text.matchAll(parenToken)) {
    if (token === "(") {
      start = depth === 0 ? index : start;
      depth += 1;
    } else {
      depth = closeParen(spans, depth, [start, index + 1]);
    }
  }
  return spans;
};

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
): string => {
  let current = text;
  for (const span of spans.toReversed()) {
    current = `${current.slice(0, span[0])}${replacement(span)}${current.slice(span[1])}`;
  }
  return current;
};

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

type SourceState = {
  inFrontmatter: boolean;
  inFence: boolean;
  fenceMarker: string;
};

const toggleFence = (state: SourceState, stripped: string): void => {
  const marker = stripped.slice(0, fenceMarkerLength);
  state.inFence = state.inFence ? marker !== state.fenceMarker : true;
  state.fenceMarker = state.inFence ? marker : "";
};

const stepSourceLine = (
  state: SourceState,
  lineNumber: number,
  rawLine: string,
): NumberedLine | undefined => {
  const stripped = rawLine.trim();
  if (state.inFrontmatter || (lineNumber === 1 && stripped === "---")) {
    state.inFrontmatter = lineNumber === 1 || stripped !== "---";
    return undefined;
  }
  if (stripped.startsWith("```") || stripped.startsWith("~~~")) {
    toggleFence(state, stripped);
    return [lineNumber, ""];
  }
  return state.inFence ? undefined : [lineNumber, rawLine];
};

/**
 * Remove YAML frontmatter and fenced code blocks, preserving 1-based line numbers.
 * @param text - Raw Markdown or plain text.
 * @returns Remaining source lines with 1-based line numbers.
 */
export const sourceLines = (text: string): readonly NumberedLine[] => {
  const state: SourceState = { inFrontmatter: false, inFence: false, fenceMarker: "" };
  const result: NumberedLine[] = [];
  for (const [index, rawLine] of text.split(/\r?\n/u).entries()) {
    const kept = stepSourceLine(state, index + 1, rawLine);
    if (kept !== undefined) {
      result.push(kept);
    }
  }
  return result;
};

const isBlockBreak = (value: string): boolean =>
  value.trim() === "" || value.trimStart().startsWith("#");

/**
 * Group lines into blocks delimited by blank lines and Markdown headings.
 * @param lines - Filtered source lines.
 * @returns Contiguous non-empty prose blocks.
 */
export const proseBlocks = (
  lines: readonly NumberedLine[],
): readonly (readonly NumberedLine[])[] => {
  const blocks: NumberedLine[][] = [];
  let current: NumberedLine[] = [];
  for (const entry of lines) {
    if (!isBlockBreak(entry[1])) {
      current.push(entry);
    } else if (current.length > 0) {
      blocks.push(current);
      current = [];
    }
  }
  return current.length > 0 ? [...blocks, current] : blocks;
};

const buildMask = (text: string): string => {
  let masked = text;
  for (const pattern of maskPatterns) {
    masked = masked.replaceAll(pattern, (match) => "x".repeat(match.length));
  }
  return replaceSpans(masked, parenthesisSpans(masked), ([start, end]) => "x".repeat(end - start));
};

/**
 * Join soft-wrapped prose lines and split into sentences while preserving start line numbers.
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
    return candidate !== "" && location !== undefined ? [[location, candidate]] : [];
  });
};

const splitBlockSentences = (block: readonly NumberedLine[]): readonly NumberedLine[] => {
  const runs: NumberedLine[][] = [[]];
  for (const [lineNumber, raw] of block) {
    const trimmed = raw.trim();
    const marker = listMarker.exec(trimmed);
    if (marker === null) {
      runs.at(lastItem)?.push([lineNumber, trimmed]);
    } else {
      runs.push([[lineNumber, trimmed.slice(marker[0].length)]]);
    }
  }
  return runs.flatMap((run) => splitProse(run));
};

/**
 * Split source lines into sentence and list-item candidates.
 * @param lines - Filtered source lines from {@link sourceLines}.
 * @returns Sentence/list-item candidates with their starting line number.
 */
export const sentences = (lines: readonly NumberedLine[]): readonly NumberedLine[] =>
  proseBlocks(lines).flatMap((block) => splitBlockSentences(block));
