/**
 * Declarative ASD-STE100 structural limits, regex patterns, and grammar rules.
 */

/** Supported ASD-STE100 text classification modes. */
export const MODES = ["procedural", "descriptive"] as const;

/** Supported ASD-STE100 text classification mode type. */
export type Mode = (typeof MODES)[number];

/**
 * Type guard for supported ASD-STE100 text classification modes.
 * @param value - Candidate mode string.
 * @returns True when `value` is a supported mode.
 */
export const isMode = (value: string): value is Mode =>
  (MODES as readonly string[]).includes(value);

/** One structural candidate reported by the checker. */
export type Finding = {
  readonly line: number;
  readonly rule: string;
  readonly message: string;
  readonly text: string;
};

/** A source line paired with its 1-based line number. */
export type NumberedLine = readonly [line: number, text: string];

/** Half-open character span `[start, end)` within a string. */
export type Span = readonly [start: number, end: number];

/** One regex-based grammar or vocabulary candidate check. */
export type GrammarRule = {
  readonly pattern: RegExp;
  readonly rule: string;
  readonly message: string;
};

/**
 * Sentence word limit and rule identifier per ASD-STE100 mode (Rules 5.1, 6.3,
 * 5.6, 7.1–7.3).
 */
export const modeSentenceLimit: Readonly<
  Record<Mode, { readonly limit: number; readonly rule: string }>
> = {
  descriptive: { limit: 25, rule: "6.3" },
  procedural: { limit: 20, rule: "5.1" },
};

/** Maximum sentences per descriptive paragraph (Rule 6.6). */
export const maxDescriptiveSentences = 6;

const contractions =
  /\b(?:aren't|can't|couldn't|didn't|doesn't|don't|hadn't|hasn't|haven't|isn't|mustn't|shan't|shouldn't|wasn't|weren't|won't|wouldn't|i'm|you're|we're|they're|it's|that's|there's|what's|who's|i've|you've|we've|they've|i'll|you'll|we'll|they'll)\b/iu;
const latinAbbreviations = /\b(?:e\.g\.|i\.e\.|etc\.)/iu;
const complexTense = /\b(?:has|have|had)\s+(?:been\s+)?[A-Za-z]+(?:ed|en)\b/iu;
const progressiveTense = /\b(?:am|is|are|was|were|be|been|being)\s+[A-Za-z]+ing\b/iu;
const passiveCandidate = /\b(?:am|is|are|was|were|be|been|being)\s+[A-Za-z]+(?:ed|en)\b/iu;
const modalCandidate = /\b(?:could|may|might|should|would)\b/iu;
const semicolon = /;/u;

// Deliberately bounded Markdown and English heuristics, not a parser or
// dictionary.
export const sentenceEnd = /[.!?](?:\s+|$)/gu;
export const inlineCode = /`[^`]+`/gu;
export const markdownLink = /\[(?<label>[^\]\n]+)\]\([^()\s]+\)/gu;
export const quotedText = /"[^"\n]*"|“[^”]*”|(?<!\w)'(?:[^'\n]|'(?=\w))+'(?!\w)|‘[^’]+’/gu;
export const wordPattern = /[A-Za-z0-9]+(?:[-_./:@'’][A-Za-z0-9]+)*/gu;
export const abbreviation = /\b(?:[A-Za-z]\.){2,}|\b(?:No|Mr|Mrs|Dr|etc)\./giu;
export const pluralSuffix = /(?<=\w)\(s\)/gu;
export const numberReference = /\bNo\.\s+\d+(?:-\d+)*/gu;
// `wordPattern` already handles decimals/fractions and hyphenated identifiers.
// Only grouped thousands need normalization; never split 180-grit or 57-21-16.
export const thousandsGroup = /(?<![\w-])\d+(?:,\d{3})+(?:\.\d+)?(?![\w-])/gu;
export const listMarker = /^(?:[-*+] |(?:\d+|[A-Za-z])[.)] |\((?:\d+|[A-Za-z])\) )\s*/u;
export const blockLabel = /^(?<kind>NOTE|WARNING|CAUTION):\s*/iu;
export const conditionWord = /\b(?:if|when)\b/u;
export const unbalancedDelimiter = /[()[\]“”"`]/u;

// Only explicit common units and the source examples; unknown units need
// review.
const numberExpr = String.raw`[+-]?\d+(?:[.,]\d+)*(?:/\d+)?`;
const unitExpr = [
  String.raw`degrees?\s+(?:Celsius|Fahrenheit)`,
  String.raw`°\s*[CF]`,
  "kg",
  "kilograms?",
  "g",
  "grams?",
  "mm",
  "cm",
  "km",
  "m",
  "in",
  "inches",
  "ft",
  "psi",
  "Nm",
  "mA",
  "A",
  "V",
  "Hz",
  "ohms?",
  "Ω",
  "seconds?",
  "minutes?",
  "hours?",
  "s",
  "ms",
  "cc/minute",
  String.raw`a\.m\.`,
  String.raw`p\.m\.`,
].join("|");
export const measurement = new RegExp(
  String.raw`(?<![\w.])${numberExpr}\s*(?:${unitExpr})(?![\w/])`,
  "gu",
);

/** Scope and heuristic disclaimer printed by the CLI and `--help`. */
export const limits = [
  "Heuristic only; not an STE compliance or dictionary check. Wrapped prose and simple",
  "Markdown lists/links are supported. Counts are estimates: unmarked titles, labels,",
  "proper nouns, formulas, unfamiliar abbreviations and units require manual review.",
  "Only digit numbers with a bounded common-unit set (including degrees Celsius, kg,",
  "ohms, psi, Nm, cc/minute and a.m./p.m.) are combined; spelled-out quantities are manual.",
  "Plain NOTE blocks use 25 words per sentence; WARNING/CAUTION blocks use 20.",
  "Quotes are assumed immutable. Inline code is excluded from grammar checks but its",
  "words still count. Complex Markdown, sentence boundaries and list paragraph counts",
  "require manual review. Nested/loose lists and prose after lists need manual review;",
  "a blank line must separate following prose. Unclosed fences/frontmatter are unsupported.",
  "GR-6 is a recommendation. No candidate does not mean compliant.",
].join(" ");

/** Grammar and vocabulary heuristic rules applied to each sentence. */
export const grammarRules: readonly GrammarRule[] = [
  { pattern: semicolon, rule: "8.1", message: "Replace the semicolon." },
  { pattern: contractions, rule: "4.2", message: "Write the contraction in full." },
  { pattern: complexTense, rule: "3.4", message: "Review the complex verb construction." },
  {
    pattern: progressiveTense,
    rule: "3.5",
    message: "Review the possible verbal -ing form; approved adjectives can match.",
  },
  {
    pattern: passiveCandidate,
    rule: "3.6",
    message:
      "Review the possible passive voice; a condition adjective or permitted unknown-agent description can match.",
  },
  {
    pattern: latinAbbreviations,
    rule: "GR-6",
    message: "Recommendation: replace the Latin abbreviation.",
  },
  {
    pattern: modalCandidate,
    rule: "1.2/1.3/1.4",
    message:
      "Vocabulary/meaning candidate: check the dictionary. COULD is permitted as past CAN, not for possibility; this heuristic cannot decide the meaning.",
  },
];

/** Patterns masked with equal-length placeholders before sentence splitting. */
export const maskPatterns: readonly RegExp[] = [markdownLink, quotedText, inlineCode, abbreviation];
