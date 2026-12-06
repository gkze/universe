/** Post-apply log verification for `org-dir`. */
import { Console, Effect, FileSystem, Option, Path, Schema } from "effect";
import { MODE_MODULO, isInsideResolved } from "#org-dir-rules";
import {
  PLAN_COLUMNS,
  PlanActionSchema,
  PlanError,
  VerifyError,
  appliedLogPath,
  parseOctal,
  parseTsvTable,
} from "#org-dir-validate";
import { pathExists, resolveCanonical } from "#org-dir-guard";
import type { PlanAction } from "#org-dir-validate";

const LOG_COLUMNS = [...PLAN_COLUMNS, "size", "status"] as const;

const NonNegativeIntFromString = Schema.NumberFromString.pipe(
  Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
);

const LoggedRowSchema = Schema.Struct({
  action: PlanActionSchema,
  dst: Schema.String,
  mode: Schema.String,
  reason: Schema.String,
  size: NonNegativeIntFromString,
  src: Schema.String,
  status: Schema.NonEmptyString,
});

type LoggedRow = typeof LoggedRowSchema.Type;

type RowCounts = {
  readonly checked: number;
  readonly notApplied: number;
  readonly problems: number;
};

const parseLoggedRows = (
  content: string,
  logPath: string,
): Effect.Effect<readonly LoggedRow[], PlanError> =>
  parseTsvTable({
    columns: LOG_COLUMNS,
    content,
    label: `log ${logPath}`,
    schema: LoggedRowSchema,
  });

const isMovedAction = (action: PlanAction): boolean => action === "move" || action === "quarantine";

const isOkMove = (row: LoggedRow): boolean => isMovedAction(row.action) && row.status === "ok";

const followHops = (rows: readonly LoggedRow[], startIndex: number, startPath: string): string => {
  let cursor = startPath;
  for (const row of rows.slice(startIndex + 1)) {
    if (isOkMove(row) && row.src === cursor) {
      cursor = row.dst;
    }
  }
  return cursor;
};

const isModeBad = (
  stat: Option.Option<FileSystem.File.Info>,
  modeStr: string,
  required: boolean,
): boolean => {
  if (!required && (modeStr.length === 0 || modeStr === "-")) {
    return false;
  }
  const expected = parseOctal(modeStr);
  if (Option.isNone(expected) || Option.isNone(stat)) {
    return true;
  }
  return stat.value.mode % MODE_MODULO !== expected.value;
};

type VerifyContext = {
  readonly destinations: ReadonlySet<string>;
  readonly root: string;
  readonly rows: readonly LoggedRow[];
};

const logIssues = (action: PlanAction, issues: readonly (readonly [boolean, string, string])[]) => {
  const failed = issues.filter(([hit]) => hit);
  return Effect.forEach(
    failed,
    ([, itemPath, reason]) => Console.log(`PROBLEM  ${action}  ${itemPath}: ${reason}`),
    { discard: true },
  ).pipe(Effect.as({ checked: 1, notApplied: 0, problems: failed.length } satisfies RowCounts));
};

const verifyMoveRow = Effect.fn("verifyMoveRow")(function* (
  row: LoggedRow,
  index: number,
  ctx: VerifyContext,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const target = followHops(ctx.rows, index, row.dst);
  const escaped = !isInsideResolved(yield* resolveCanonical(target), ctx.root, path.sep);
  const srcLeft =
    isMovedAction(row.action) && (yield* pathExists(row.src)) && !ctx.destinations.has(row.src);
  const stat = yield* fs.stat(target).pipe(Effect.option);
  const sizeBad =
    Option.isNone(stat) ||
    (row.action !== "extract" &&
      stat.value.type !== "Directory" &&
      Number(stat.value.size) !== row.size);
  const sizeMsg = Option.isNone(stat)
    ? "destination missing"
    : `size mismatch (expected ${String(row.size)}, got ${String(stat.value.size)})`;
  return yield* logIssues(row.action, [
    [escaped, target, "destination resolves outside target root"],
    [srcLeft, row.src, "source still exists"],
    [sizeBad, target, sizeMsg],
    [
      row.action !== "extract" && isModeBad(stat, row.mode, false),
      target,
      `mode mismatch (expected ${row.mode})`,
    ],
  ]);
});

const verifyChmodRow = Effect.fn("verifyChmodRow")(function* (
  row: LoggedRow,
  index: number,
  ctx: VerifyContext,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const target = followHops(ctx.rows, index, row.src);
  const escaped = !isInsideResolved(yield* resolveCanonical(target), ctx.root, path.sep);
  const stat = yield* fs.stat(target).pipe(Effect.option);
  const modeMsg = Option.isNone(stat) ? "target missing" : `mode mismatch (expected ${row.mode})`;
  return yield* logIssues("chmod", [
    [escaped, target, "target resolves outside target root"],
    [isModeBad(stat, row.mode, true), target, modeMsg],
  ]);
});

const verifyLoggedRow = Effect.fn("verifyLoggedRow")(function* (
  row: LoggedRow,
  index: number,
  ctx: VerifyContext,
) {
  if (row.status !== "ok") {
    yield* Console.log(`NOT APPLIED  ${row.src}: ${row.status}`);
    const failed = row.status.startsWith("failed") || row.status.startsWith("moved:");
    return { checked: 0, notApplied: 1, problems: failed ? 1 : 0 };
  }
  return row.action === "chmod"
    ? yield* verifyChmodRow(row, index, ctx)
    : yield* verifyMoveRow(row, index, ctx);
});

const sumCounts = (counts: readonly RowCounts[]): RowCounts => {
  let checked = 0;
  let notApplied = 0;
  let problems = 0;
  for (const item of counts) {
    checked += item.checked;
    notApplied += item.notApplied;
    problems += item.problems;
  }
  return { checked, notApplied, problems };
};

const buildVerifyContext = (rows: readonly LoggedRow[], root: string): VerifyContext => {
  const destinations = new Set<string>();
  for (const row of rows) {
    if (isOkMove(row)) {
      destinations.delete(row.src);
      destinations.add(row.dst);
    } else if (row.action === "extract" && row.status === "ok") {
      destinations.add(row.dst);
    }
  }
  return { destinations, root, rows };
};

/** Reconcile an executed plan's `.applied.tsv` log against the live filesystem. */
export const runVerify = Effect.fn("runVerify")(function* (root: string, planPath: string) {
  const fs = yield* FileSystem.FileSystem;
  const logPath = appliedLogPath(yield* resolveCanonical(planPath));
  if (!(yield* fs.exists(logPath))) {
    yield* Effect.fail(new PlanError({ detail: `no applied log at ${logPath}` }));
  }
  const rows = yield* parseLoggedRows(yield* fs.readFileString(logPath), logPath);
  const ctx = buildVerifyContext(rows, root);
  const summary = sumCounts(
    yield* Effect.forEach(rows, (row, index) => verifyLoggedRow(row, index, ctx)),
  );
  yield* Console.log(
    `\nverified rows: ${String(summary.checked)}  not applied: ${String(summary.notApplied)}  problems: ${String(summary.problems)}`,
  );
  if (summary.problems > 0) {
    yield* Effect.fail(new VerifyError({ problems: summary.problems }));
  }
});
