/**
 * TSV table parsing, octal mode parsing, and plan/verify error types for
 * `org-dir`.
 */
import { OCTAL_RADIX, TSV_EXT_LENGTH } from "#org-dir-rules";
import { err, isErr, ok } from "#org-dir-result";
import type { Result } from "#org-dir-result";

export const PLAN_COLUMNS = ["action", "src", "dst", "reason", "mode"] as const;
export const PLAN_ACTIONS = ["move", "quarantine", "extract", "chmod"] as const;
const FIRST_DATA_LINE = 2;
const OCTAL_MODE_RE = /^[0-7]{3,4}$/u;

export type PlanAction = (typeof PLAN_ACTIONS)[number];

export const isPlanAction = (value: string): value is PlanAction =>
  (PLAN_ACTIONS as readonly string[]).includes(value);

export type PlanRow = {
  readonly action: PlanAction;
  readonly dst: string;
  readonly mode: string;
  readonly reason: string;
  readonly src: string;
};

export type PlanError = {
  readonly _tag: "PlanError";
  readonly detail: string;
  readonly message: string;
};

export const planError = (detail: string): PlanError => ({
  _tag: "PlanError",
  detail,
  message: detail,
});

export type VerifyError = {
  readonly _tag: "VerifyError";
  readonly message: string;
  readonly problems: number;
};

export const verifyError = (problems: number): VerifyError => ({
  _tag: "VerifyError",
  message: `${String(problems)} problem(s) found.`,
  problems,
});

export const parseOctal = (mode: string): number | undefined =>
  OCTAL_MODE_RE.test(mode) ? Number.parseInt(mode, OCTAL_RADIX) : undefined;

export const hasExplicitMode = (mode: string): boolean => mode.length > 0 && mode !== "-";

export const allowsSuffix = (reason: string): boolean => reason.trimEnd().endsWith("[suffix]");

export const appliedLogPath = (planPath: string): string =>
  planPath.endsWith(".tsv")
    ? `${planPath.slice(0, -TSV_EXT_LENGTH)}.applied.tsv`
    : `${planPath}.applied.tsv`;

type TsvTableOptions<Row> = {
  readonly columns: readonly string[];
  readonly content: string;
  readonly decode: (record: Readonly<Record<string, string>>) => Result<Row, string>;
  readonly label: string;
};

type TsvRowInput<Row> = {
  readonly headersLength: number;
  readonly index: ReadonlyMap<string, number>;
  readonly line: number;
  readonly options: TsvTableOptions<Row>;
  readonly text: string;
};

const parseTsvRow = <Row>({
  headersLength,
  index,
  line,
  options,
  text,
}: TsvRowInput<Row>): Result<Row, PlanError> => {
  const rowError = (detail: string): PlanError =>
    planError(`${options.label} row ${String(line)}: ${detail}`);
  const parts = text.split("\t");
  if (parts.length !== headersLength) {
    return err(rowError(`expected ${String(headersLength)} columns, got ${String(parts.length)}`));
  }
  const raw = Object.fromEntries(
    options.columns.map((col) => {
      const pos = index.get(col);
      return [col, pos === undefined ? "" : (parts[pos] ?? "").trim()];
    }),
  );
  const decoded = options.decode(raw);
  return isErr(decoded) ? err(rowError(decoded.error)) : decoded;
};

const parseTsvBody = <Row>(
  options: TsvTableOptions<Row>,
  headers: readonly string[],
  rawLines: readonly string[],
): Result<readonly Row[], PlanError> => {
  const index = new Map(headers.map((name, pos) => [name, pos] as const));
  const dataLines = rawLines
    .slice(1)
    .map((text, offset) => ({ line: offset + FIRST_DATA_LINE, text }))
    .filter(({ text }) => text.trim().length > 0);
  const rows: Row[] = [];
  for (const { line, text } of dataLines) {
    const parsed = parseTsvRow({ headersLength: headers.length, index, line, options, text });
    if (isErr(parsed)) {
      return parsed;
    }
    rows.push(parsed.value);
  }
  return ok(rows);
};

const findDuplicateHeaders = (headers: readonly string[]): readonly string[] => {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const header of headers) {
    if (seen.has(header)) {
      duplicates.add(header);
    } else {
      seen.add(header);
    }
  }
  return [...duplicates];
};

export const parseTsvTable = <Row>(
  options: TsvTableOptions<Row>,
): Result<readonly Row[], PlanError> => {
  const rawLines = options.content.split(/\r?\n/u);
  const headers = (rawLines[0] ?? "").split("\t").map((cell) => cell.trim());
  const duplicates = findDuplicateHeaders(headers);
  if (duplicates.length > 0) {
    return err(planError(`${options.label} duplicate columns: ${duplicates.join(", ")}`));
  }
  const missing = options.columns.filter((col) => !headers.includes(col));
  return missing.length > 0
    ? err(planError(`${options.label} missing columns: ${missing.join(", ")}`))
    : parseTsvBody(options, headers, rawLines);
};

const decodePlanRow = (raw: Readonly<Record<string, string>>): Result<PlanRow, string> => {
  const action = raw["action"] ?? "";
  if (!isPlanAction(action)) {
    return err(`invalid action ${JSON.stringify(action)}`);
  }
  return ok({
    action,
    dst: raw["dst"] ?? "",
    mode: raw["mode"] ?? "",
    reason: raw["reason"] ?? "",
    src: raw["src"] ?? "",
  });
};

export const parsePlanTsv = (
  content: string,
  planPath: string,
): Result<readonly PlanRow[], PlanError> =>
  parseTsvTable({
    columns: PLAN_COLUMNS,
    content,
    decode: decodePlanRow,
    label: `plan ${planPath}`,
  });
