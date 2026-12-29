/**
 * Post-apply log verification for `org-dir`.
 */
import type { IoError, Result } from "#org-dir-result";
import { MODE_MODULO, isInsideResolved } from "#org-dir-rules";
import {
  PLAN_COLUMNS,
  appliedLogPath,
  hasExplicitMode,
  isPlanAction,
  parseOctal,
  parseTsvTable,
  planError,
  verifyError,
} from "#org-dir-tsv";
import type { PlanAction, PlanError, VerifyError } from "#org-dir-tsv";
import { err, fold, ioError, isErr, ok, okVoid, writeLines } from "#org-dir-result";
import { expandHome, pathExists, resolveCanonical } from "#org-dir-guard";
import { readFile, realpath, stat } from "node:fs/promises";
import type { Stats } from "node:fs";
import path from "node:path";

const LOG_COLUMNS = [...PLAN_COLUMNS, "size", "status"] as const;
const NON_NEGATIVE_INT_RE = /^\d+$/u;

type LoggedRow = {
  readonly action: PlanAction;
  readonly dst: string;
  readonly mode: string;
  readonly reason: string;
  readonly size: number;
  readonly src: string;
  readonly status: string;
};

type RowCounts = {
  readonly checked: number;
  readonly notApplied: number;
  readonly problems: number;
};

type RowReport = {
  readonly counts: RowCounts;
  readonly lines: readonly string[];
};

const decodeLoggedRow = (raw: Readonly<Record<string, string>>): Result<LoggedRow, string> => {
  const action = raw["action"] ?? "";
  if (!isPlanAction(action)) {
    return err(`invalid action ${JSON.stringify(action)}`);
  }
  const sizeStr = raw["size"] ?? "";
  if (!NON_NEGATIVE_INT_RE.test(sizeStr)) {
    return err(`invalid size ${JSON.stringify(sizeStr)}`);
  }
  const status = raw["status"] ?? "";
  if (status.length === 0) {
    return err("empty status");
  }
  return ok({
    action,
    dst: raw["dst"] ?? "",
    mode: raw["mode"] ?? "",
    reason: raw["reason"] ?? "",
    size: Math.trunc(Number(sizeStr)),
    src: raw["src"] ?? "",
    status,
  });
};

const parseLoggedRows = (
  content: string,
  logPath: string,
): Result<readonly LoggedRow[], PlanError> =>
  parseTsvTable({
    columns: LOG_COLUMNS,
    content,
    decode: decodeLoggedRow,
    label: `log ${logPath}`,
  });

const isMovedAction = (action: PlanAction): boolean => action === "move" || action === "quarantine";
const isOkMove = (row: LoggedRow): boolean => isMovedAction(row.action) && row.status === "ok";

const followHops = (rows: readonly LoggedRow[], startIndex: number, startPath: string): string =>
  fold(rows.slice(startIndex + 1), startPath, (cursor, row) =>
    isOkMove(row) && row.src === cursor ? row.dst : cursor,
  );

const safeStat = async (target: string): Promise<Stats | undefined> => {
  try {
    return await stat(target);
  } catch {
    return undefined;
  }
};

const isModeBad = (info: Stats | undefined, modeStr: string, required: boolean): boolean => {
  if (!required && !hasExplicitMode(modeStr)) {
    return false;
  }
  const expected = parseOctal(modeStr);
  return expected === undefined || info === undefined ? true : info.mode % MODE_MODULO !== expected;
};

type VerifyContext = {
  readonly destinations: ReadonlySet<string>;
  readonly root: string;
  readonly rows: readonly LoggedRow[];
};

const collectIssues = (
  action: PlanAction,
  issues: readonly (readonly [boolean, string, string])[],
): RowReport => {
  const lines = issues.flatMap(([hit, itemPath, reason]) =>
    hit ? [`PROBLEM  ${action}  ${itemPath}: ${reason}`] : [],
  );
  return {
    counts: { checked: 1, notApplied: 0, problems: lines.length },
    lines,
  };
};

const verifyMoveRow = async (
  row: LoggedRow,
  index: number,
  ctx: VerifyContext,
): Promise<RowReport> => {
  const target = followHops(ctx.rows, index, row.dst);
  const [resolvedTarget, srcExists, info] = await Promise.all([
    resolveCanonical(target),
    isMovedAction(row.action) ? pathExists(row.src) : Promise.resolve(false),
    safeStat(target),
  ]);
  const escaped = !isInsideResolved(resolvedTarget, ctx.root, path.sep);
  const srcLeft = srcExists && !ctx.destinations.has(row.src);
  const sizeBad =
    info === undefined
      ? true
      : row.action !== "extract" && !info.isDirectory() && info.size !== row.size;
  const sizeMsg =
    info === undefined
      ? "destination missing"
      : `size mismatch (expected ${String(row.size)}, got ${String(info.size)})`;
  return collectIssues(row.action, [
    [escaped, target, "destination resolves outside target root"],
    [srcLeft, row.src, "source still exists"],
    [sizeBad, target, sizeMsg],
    [
      row.action !== "extract" && isModeBad(info, row.mode, false),
      target,
      `mode mismatch (expected ${row.mode})`,
    ],
  ]);
};

const verifyChmodRow = async (
  row: LoggedRow,
  index: number,
  ctx: VerifyContext,
): Promise<RowReport> => {
  const target = followHops(ctx.rows, index, row.src);
  const [resolvedTarget, info] = await Promise.all([resolveCanonical(target), safeStat(target)]);
  const escaped = !isInsideResolved(resolvedTarget, ctx.root, path.sep);
  const modeMsg = info === undefined ? "target missing" : `mode mismatch (expected ${row.mode})`;
  return collectIssues("chmod", [
    [escaped, target, "target resolves outside target root"],
    [isModeBad(info, row.mode, true), target, modeMsg],
  ]);
};

const verifyLoggedRow = (row: LoggedRow, index: number, ctx: VerifyContext): Promise<RowReport> => {
  if (row.status !== "ok") {
    const failed = row.status.startsWith("failed") || row.status.startsWith("moved:");
    return Promise.resolve({
      counts: { checked: 0, notApplied: 1, problems: failed ? 1 : 0 },
      lines: [`NOT APPLIED  ${row.src}: ${row.status}`],
    });
  }
  return row.action === "chmod" ? verifyChmodRow(row, index, ctx) : verifyMoveRow(row, index, ctx);
};

const ZERO_COUNTS: RowCounts = { checked: 0, notApplied: 0, problems: 0 };

const sumCounts = (counts: readonly RowCounts[]): RowCounts =>
  fold(counts, ZERO_COUNTS, (acc, item) => ({
    checked: acc.checked + item.checked,
    notApplied: acc.notApplied + item.notApplied,
    problems: acc.problems + item.problems,
  }));

const buildVerifyContext = (rows: readonly LoggedRow[], root: string): VerifyContext => ({
  destinations: fold(rows, new Set<string>(), (destinations, row) => {
    const next = new Set(destinations);
    if (isOkMove(row)) {
      next.delete(row.src);
      next.add(row.dst);
    } else if (row.action === "extract" && row.status === "ok") {
      next.add(row.dst);
    }
    return next;
  }),
  root,
  rows,
});

const renderVerifyReport = (reports: readonly RowReport[]) => {
  const summary = sumCounts(reports.map((report) => report.counts));
  const lines = [
    ...reports.flatMap((report) => report.lines),
    `\nverified rows: ${String(summary.checked)}  not applied: ${String(summary.notApplied)}  problems: ${String(summary.problems)}`,
  ];
  return { lines, summary };
};

const readAppliedRows = async (
  planPath: string,
): Promise<Result<readonly LoggedRow[], PlanError | IoError>> => {
  const logPath = appliedLogPath(await resolveCanonical(planPath));
  if (!(await pathExists(logPath))) {
    return err(planError(`no applied log at ${logPath}`));
  }
  try {
    return parseLoggedRows(await readFile(logPath, "utf8"), logPath);
  } catch (error) {
    return err(ioError(error));
  }
};

const resolveTargetRoot = async (target: string): Promise<Result<string, IoError>> => {
  try {
    return ok(await realpath(expandHome(target)));
  } catch (error) {
    return err(ioError(error));
  }
};

const verifyRows = async (
  rows: readonly LoggedRow[],
  root: string,
): Promise<Result<void, VerifyError>> => {
  const ctx = buildVerifyContext(rows, root);
  const reports = await Promise.all(rows.map((row, index) => verifyLoggedRow(row, index, ctx)));
  const { lines, summary } = renderVerifyReport(reports);
  writeLines(lines);
  return summary.problems > 0 ? err(verifyError(summary.problems)) : okVoid;
};

export const runVerify = async (
  target: string,
  planPath: string,
): Promise<Result<void, PlanError | VerifyError | IoError>> => {
  const rootResult = await resolveTargetRoot(target);
  if (isErr(rootResult)) {
    return rootResult;
  }
  const rowsResult = await readAppliedRows(planPath);
  return isErr(rowsResult) ? rowsResult : verifyRows(rowsResult.value, rootResult.value);
};
