/**
 * Plan execution and applied-log writer for `org-dir`.
 */
import type { IoError, Result } from "#org-dir-result";
import {
  PLAN_COLUMNS,
  allowsSuffix,
  appliedLogPath,
  parsePlanTsv,
  planError,
  verifyError,
} from "#org-dir-tsv";
import type { PlanError, PlanRow, VerifyError } from "#org-dir-tsv";
import type {
  RowValidation,
  ValidatedChmodRow,
  ValidatedRow,
  ValidatedTransferRow,
} from "#org-dir-validate";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { err, ioError, isErr, ok, okVoid, toErrorMessage, writeLines } from "#org-dir-result";
import { extractArchive, nodeArchiveTool } from "#org-dir-archive";
import { fileSize, pathExists, resolveCanonical } from "#org-dir-guard";
import type { ArchiveTool } from "#org-dir-archive";
import { MAX_UNIQUE_ATTEMPTS } from "#org-dir-rules";
import path from "node:path";
import { validateRow } from "#org-dir-validate";

type AppliedRow = PlanRow & { readonly size: number; readonly status: string };
type BlockedRow = { readonly problem: string; readonly row: PlanRow };
export type ApplyError = PlanError | VerifyError | IoError;

const formatTsvLine = (fields: readonly string[]): string =>
  fields.map((field) => field.replaceAll(/[\t\r\n]+/gu, " ")).join("\t");

const formatAppliedRow = (row: AppliedRow): string =>
  formatTsvLine([row.action, row.src, row.dst, row.reason, row.mode, String(row.size), row.status]);

const findFreeSuffix = async (
  parts: {
    readonly dir: string;
    readonly dst: string;
    readonly ext: string;
    readonly stem: string;
  },
  counter: number,
): Promise<Result<string, PlanError>> => {
  if (counter > MAX_UNIQUE_ATTEMPTS) {
    return err(
      planError(`exhausted ${String(MAX_UNIQUE_ATTEMPTS)} unique suffix attempts for ${parts.dst}`),
    );
  }
  const candidate = path.join(parts.dir, `${parts.stem} (${String(counter)})${parts.ext}`);
  return (await pathExists(candidate)) ? findFreeSuffix(parts, counter + 1) : ok(candidate);
};

const uniquePath = async (dst: string): Promise<Result<string, PlanError>> => {
  if (!(await pathExists(dst))) {
    return ok(dst);
  }
  const ext = path.extname(dst);
  return findFreeSuffix({ dir: path.dirname(dst), dst, ext, stem: path.basename(dst, ext) }, 1);
};

const applyChmodAfterMove = async (finalDst: string, octal: number): Promise<string> => {
  try {
    await chmod(finalDst, octal);
    return "ok";
  } catch (error) {
    return `moved: chmod failed: ${toErrorMessage(error)}`;
  }
};

const performMoveOrExtract = async (
  validated: ValidatedTransferRow,
  finalDst: string,
  archiveTool: ArchiveTool,
): Promise<string> => {
  try {
    await mkdir(path.dirname(finalDst), { recursive: true });
    if (validated.action === "extract") {
      const extracted = await extractArchive(validated.srcReal, finalDst, archiveTool);
      return isErr(extracted) ? `failed: ${extracted.error.message}` : "ok";
    }
    await rename(validated.srcReal, finalDst);
    return validated.mode === undefined
      ? "ok"
      : await applyChmodAfterMove(finalDst, validated.mode);
  } catch (error) {
    return `failed: ${toErrorMessage(error)}`;
  }
};

const executeChmod = async (validated: ValidatedChmodRow): Promise<AppliedRow> => {
  try {
    await chmod(validated.srcReal, validated.mode);
    return { ...validated.row, size: 0, src: validated.srcReal, status: "ok" };
  } catch (error) {
    return {
      ...validated.row,
      size: 0,
      src: validated.srcReal,
      status: `failed: ${toErrorMessage(error)}`,
    };
  }
};

const executeTransfer = async (
  validated: ValidatedTransferRow,
  archiveTool: ArchiveTool,
): Promise<AppliedRow> => {
  const size = (await fileSize(validated.srcReal)) ?? 0;
  const dstExists = await pathExists(validated.dstReal);
  const base = { ...validated.row, dst: validated.dstReal, size, src: validated.srcReal };
  if (dstExists && !allowsSuffix(validated.row.reason)) {
    return { ...base, status: "conflict" };
  }
  const dstResult = dstExists ? await uniquePath(validated.dstReal) : ok(validated.dstReal);
  if (isErr(dstResult)) {
    return { ...base, status: `failed: ${dstResult.error.message}` };
  }
  const status = await performMoveOrExtract(validated, dstResult.value, archiveTool);
  return { ...base, dst: dstResult.value, status };
};

const executeRow = (validated: ValidatedRow, archiveTool: ArchiveTool): Promise<AppliedRow> =>
  validated.action === "chmod" ? executeChmod(validated) : executeTransfer(validated, archiveTool);

const initAppliedLog = async (
  logPath: string,
  blockedRows: readonly AppliedRow[],
): Promise<Result<void, PlanError | IoError>> => {
  if (await pathExists(logPath)) {
    return err(
      planError(
        `applied log already exists: ${logPath}; write a new plan/pass instead of re-applying`,
      ),
    );
  }
  const header = `${formatTsvLine([...PLAN_COLUMNS, "size", "status"])}\n`;
  const body =
    blockedRows.length > 0 ? `${blockedRows.map((row) => formatAppliedRow(row)).join("\n")}\n` : "";
  try {
    await writeFile(logPath, `${header}${body}`, { flag: "wx" });
    return okVoid;
  } catch (error) {
    return err(ioError(error));
  }
};

const executeAllRows = async (
  logPath: string,
  executable: readonly ValidatedRow[],
  archiveTool: ArchiveTool,
): Promise<Result<readonly AppliedRow[], IoError>> => {
  const executed: AppliedRow[] = [];
  for (const validated of executable) {
    // Rows execute sequentially because later rows may depend on earlier moves.
    // eslint-disable-next-line no-await-in-loop
    const applied = await executeRow(validated, archiveTool);
    try {
      // eslint-disable-next-line no-await-in-loop
      await writeFile(logPath, `${formatAppliedRow(applied)}\n`, { flag: "a" });
    } catch (error) {
      return err(ioError(error));
    }
    executed.push(applied);
  }
  return ok(executed);
};

const reportApplied = (
  logPath: string,
  results: readonly AppliedRow[],
): Result<void, VerifyError> => {
  const okCount = results.filter((item) => item.status === "ok").length;
  writeLines([
    `applied: ${String(okCount)}  blocked/failed: ${String(results.length - okCount)}\nlog: ${logPath}`,
  ]);
  return okCount < results.length ? err(verifyError(results.length - okCount)) : okVoid;
};

const finishApply = async (
  input: {
    readonly blocked: readonly BlockedRow[];
    readonly executable: readonly ValidatedRow[];
    readonly planAbs: string;
  },
  archiveTool: ArchiveTool,
): Promise<Result<void, ApplyError>> => {
  const logPath = appliedLogPath(input.planAbs);
  const blockedRows: readonly AppliedRow[] = input.blocked.map(({ problem, row }) => ({
    ...row,
    size: 0,
    status: problem,
  }));
  const initResult = await initAppliedLog(logPath, blockedRows);
  if (isErr(initResult)) {
    return initResult;
  }
  const executedResult = await executeAllRows(logPath, input.executable, archiveTool);
  return isErr(executedResult)
    ? executedResult
    : reportApplied(logPath, [...blockedRows, ...executedResult.value]);
};

export type ApplyOptions = {
  readonly planPath: string;
  readonly records: string;
  readonly root: string;
  readonly yes: boolean;
};

const validateRowsSequential = async (
  rows: readonly PlanRow[],
  root: string,
  recordsRoot: string,
): Promise<readonly RowValidation[]> => {
  let shadow: ReadonlyMap<string, boolean> = new Map();
  const results: RowValidation[] = [];
  for (const row of rows) {
    // Shadow validation threads state sequentially across rows.
    // eslint-disable-next-line no-await-in-loop
    const { result, shadow: nextShadow } = await validateRow(row, { recordsRoot, root, shadow });
    shadow = nextShadow;
    results.push(result);
  }
  return results;
};

const validateAll = async (
  planAbs: string,
  root: string,
  records: string,
): Promise<Result<readonly RowValidation[], PlanError | IoError>> => {
  try {
    const content = await readFile(planAbs, "utf8");
    const parsed = parsePlanTsv(content, planAbs);
    if (isErr(parsed)) {
      return parsed;
    }
    return ok(await validateRowsSequential(parsed.value, root, path.join(root, records)));
  } catch (error) {
    return err(ioError(error));
  }
};

const partitionValidation = (checked: readonly RowValidation[]) => ({
  blocked: checked.flatMap((item): readonly BlockedRow[] =>
    item._tag === "Blocked" ? [{ problem: item.problem, row: item.row }] : [],
  ),
  executable: checked.flatMap((item): readonly ValidatedRow[] =>
    item._tag === "Valid" ? [item.validated] : [],
  ),
});

export const runApply = async (
  options: ApplyOptions,
  archiveTool: ArchiveTool = nodeArchiveTool,
): Promise<Result<void, ApplyError>> => {
  const planAbs = await resolveCanonical(options.planPath);
  const checkedResult = await validateAll(planAbs, options.root, options.records);
  if (isErr(checkedResult)) {
    return checkedResult;
  }
  const { blocked, executable } = partitionValidation(checkedResult.value);
  writeLines([
    `\nrows: ${String(checkedResult.value.length)}  executable: ${String(executable.length)}  blocked: ${String(blocked.length)}`,
    ...blocked.map(
      ({ problem, row }) => `BLOCKED  ${row.action}  ${row.src} -> ${row.dst}: ${problem}`,
    ),
  ]);
  if (!options.yes || (executable.length === 0 && blocked.length === 0)) {
    writeLines([
      options.yes
        ? "\nnothing to apply."
        : "\ndry run: nothing changed. Re-run with --yes to apply.",
    ]);
    return okVoid;
  }
  return finishApply({ blocked, executable, planAbs }, archiveTool);
};
