/** Plan execution and applied-log writer for `org-dir`. */
import * as Subprocess from "@universe/effect-bun/Subprocess";
import { Console, Effect, FileSystem, Option, Path } from "effect";
import { MAX_UNIQUE_ATTEMPTS, isInsideResolved } from "#org-dir-rules";
import {
  PLAN_COLUMNS,
  PlanError,
  VerifyError,
  appliedLogPath,
  parsePlanTsv,
  validateRow,
} from "#org-dir-validate";
import type {
  PlanRow,
  ValidateContext,
  ValidatedChmodRow,
  ValidatedRow,
  ValidatedTransferRow,
} from "#org-dir-validate";
import { pathExists, resolveCanonical } from "#org-dir-guard";
import { randomUUID } from "node:crypto";

type AppliedRow = PlanRow & { readonly size: number; readonly status: string };
type BlockedRow = { readonly problem: string; readonly row: PlanRow };

const WINDOWS_DRIVE_RE = /^[a-zA-Z]:/u;
const SAFE_ARCHIVE_ENTRY_RE = /^[-d]/u;
const ZIP_MIN_LINES = 3;
const ZIP_HEADER_LINES = 2;
const ZIP_TRAILER_LINES = 1;

const formatTsvLine = (fields: readonly string[]): string =>
  fields.map((field) => field.replaceAll(/[\t\r\n]+/gu, " ")).join("\t");

const formatAppliedRow = (row: AppliedRow): string =>
  formatTsvLine([row.action, row.src, row.dst, row.reason, row.mode, String(row.size), row.status]);

const uniquePath = Effect.fn("uniquePath")(function* (dst: string) {
  const path = yield* Path.Path;
  if (!(yield* pathExists(dst))) {
    return dst;
  }
  const dir = path.dirname(dst);
  const ext = path.extname(dst);
  const stem = path.basename(dst, ext);
  const findFree = (counter: number): Effect.Effect<string, PlanError, FileSystem.FileSystem> =>
    Effect.gen(function* () {
      if (counter > MAX_UNIQUE_ATTEMPTS) {
        return yield* Effect.fail(
          new PlanError({
            detail: `exhausted ${String(MAX_UNIQUE_ATTEMPTS)} unique suffix attempts for ${dst}`,
          }),
        );
      }
      const candidate = path.join(dir, `${stem} (${String(counter)})${ext}`);
      const taken = yield* pathExists(candidate);
      return taken ? yield* findFree(counter + 1) : candidate;
    });
  return yield* findFree(1);
});

const validateArchiveMembers = Effect.fn("validateArchiveMembers")(function* (
  members: readonly string[],
  destination: string,
) {
  const path = yield* Path.Path;
  const destResolved = path.resolve(destination);
  const bad = members.find(
    (member) =>
      member.startsWith("/") ||
      member.startsWith("\\") ||
      WINDOWS_DRIVE_RE.test(member) ||
      member.split(/[/\\]/u).includes("..") ||
      !isInsideResolved(path.resolve(destResolved, member), destResolved, path.sep),
  );
  if (bad !== undefined) {
    yield* Effect.fail(
      new PlanError({ detail: `unsafe archive member path: ${JSON.stringify(bad)}` }),
    );
  }
});

const archiveEntryLines = (listing: readonly string[], isZip: boolean): readonly string[] => {
  const nonEmpty = listing.filter((line) => line.length > 0);
  if (!isZip) {
    return nonEmpty;
  }
  const hasZipHeader =
    nonEmpty.length >= ZIP_MIN_LINES &&
    (nonEmpty[0]?.startsWith("Archive:") ?? false) &&
    (nonEmpty[1]?.startsWith("Zip file size:") ?? false);
  return hasZipHeader
    ? nonEmpty.slice(ZIP_HEADER_LINES, nonEmpty.length - ZIP_TRAILER_LINES)
    : nonEmpty;
};

const inspectArchive = Effect.fn("inspectArchive")(function* (
  archive: string,
  destination: string,
  isZip: boolean,
) {
  const namesArgv: Subprocess.Argv = isZip ? ["unzip", "-Z1", archive] : ["tar", "-tf", archive];
  const listArgv: Subprocess.Argv = isZip ? ["unzip", "-Z", archive] : ["tar", "-tvf", archive];
  const names = (yield* Subprocess.output(namesArgv))
    .split(/\r?\n/u)
    .filter((line) => line.length > 0);
  yield* validateArchiveMembers(names, destination);
  const listing = (yield* Subprocess.output(listArgv)).split(/\r?\n/u);
  const entries = archiveEntryLines(listing, isZip);
  if (entries.some((line) => !SAFE_ARCHIVE_ENTRY_RE.test(line))) {
    yield* Effect.fail(
      new PlanError({ detail: `archive contains unsupported entry type: ${archive}` }),
    );
  }
});

const extractArchive = Effect.fn("extractArchive")(function* (
  archive: string,
  destination: string,
) {
  const fs = yield* FileSystem.FileSystem;
  if (yield* pathExists(destination)) {
    yield* Effect.fail(
      new PlanError({ detail: `extract destination already exists: ${destination}` }),
    );
  }
  const isZip = archive.toLowerCase().endsWith(".zip");
  yield* inspectArchive(archive, destination, isZip);
  const staging = `${destination}.extract.${String(process.pid)}.${randomUUID()}`;
  yield* fs.makeDirectory(staging, { recursive: true });
  yield* (
    isZip
      ? Subprocess.output(["unzip", "-q", "-n", archive, "-d", staging])
      : Subprocess.output(["tar", "-xf", archive, "-C", staging])
  ).pipe(
    Effect.andThen(fs.rename(staging, destination)),
    Effect.onError(() => fs.remove(staging, { force: true, recursive: true }).pipe(Effect.ignore)),
  );
});

const performMoveOrExtract = Effect.fn("performMoveOrExtract")(function* (
  validated: ValidatedTransferRow,
  finalDst: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(path.dirname(finalDst), { recursive: true });
  if (validated.action === "extract") {
    yield* extractArchive(validated.srcReal, finalDst);
    return "ok";
  }
  yield* fs.rename(validated.srcReal, finalDst);
  return yield* Option.match(validated.mode, {
    onNone: () => Effect.succeed("ok"),
    onSome: (octal) =>
      fs.chmod(finalDst, octal).pipe(
        Effect.as("ok"),
        Effect.catch((error) => Effect.succeed(`moved: chmod failed: ${String(error)}`)),
      ),
  });
});

const executeChmod = Effect.fn("executeChmod")(function* (validated: ValidatedChmodRow) {
  const fs = yield* FileSystem.FileSystem;
  const status = yield* fs.chmod(validated.srcReal, validated.mode).pipe(
    Effect.as("ok"),
    Effect.catch((error) => Effect.succeed(`failed: ${String(error)}`)),
  );
  return { ...validated.row, size: 0, src: validated.srcReal, status } satisfies AppliedRow;
});

const executeTransfer = Effect.fn("executeTransfer")(function* (validated: ValidatedTransferRow) {
  const fs = yield* FileSystem.FileSystem;
  const size = yield* fs.stat(validated.srcReal).pipe(
    Effect.map((info) => Number(info.size)),
    Effect.orElseSucceed(() => 0),
  );
  const dstExists = yield* pathExists(validated.dstReal);
  const base = { ...validated.row, dst: validated.dstReal, size, src: validated.srcReal };
  if (dstExists && !validated.row.reason.trimEnd().endsWith("[suffix]")) {
    return { ...base, status: "conflict" } satisfies AppliedRow;
  }
  return yield* (
    dstExists ? uniquePath(validated.dstReal) : Effect.succeed(validated.dstReal)
  ).pipe(
    Effect.flatMap((finalDst) =>
      performMoveOrExtract(validated, finalDst).pipe(
        Effect.map((status) => ({ ...base, dst: finalDst, status })),
      ),
    ),
    Effect.catch((error) => Effect.succeed({ ...base, status: `failed: ${String(error)}` })),
  );
});

const executeRow = (validated: ValidatedRow) =>
  validated.action === "chmod" ? executeChmod(validated) : executeTransfer(validated);

const initAppliedLog = Effect.fn("initAppliedLog")(function* (
  logPath: string,
  blockedRows: readonly AppliedRow[],
) {
  const fs = yield* FileSystem.FileSystem;
  if (yield* pathExists(logPath)) {
    yield* Effect.fail(
      new PlanError({
        detail: `applied log already exists: ${logPath}; write a new plan/pass instead of re-applying`,
      }),
    );
  }
  const header = `${formatTsvLine([...PLAN_COLUMNS, "size", "status"])}\n`;
  const body =
    blockedRows.length > 0 ? `${blockedRows.map((row) => formatAppliedRow(row)).join("\n")}\n` : "";
  yield* fs.writeFileString(logPath, `${header}${body}`, { flag: "wx" });
});

const appendAppliedRow = (logPath: string, row: AppliedRow) =>
  FileSystem.FileSystem.use((fs) =>
    fs.writeFileString(logPath, `${formatAppliedRow(row)}\n`, { flag: "a" }),
  );

const finishApply = Effect.fn("finishApply")(function* (
  planAbs: string,
  executable: readonly ValidatedRow[],
  blocked: readonly BlockedRow[],
) {
  const logPath = appliedLogPath(planAbs);
  const blockedRows: readonly AppliedRow[] = blocked.map(({ problem, row }) => ({
    ...row,
    size: 0,
    status: problem,
  }));
  yield* initAppliedLog(logPath, blockedRows);
  const executed = yield* Effect.forEach(executable, (validated) =>
    executeRow(validated).pipe(Effect.tap((applied) => appendAppliedRow(logPath, applied))),
  );
  const results: readonly AppliedRow[] = [...blockedRows, ...executed];
  const okCount = results.filter((item) => item.status === "ok").length;
  yield* Console.log(
    `applied: ${String(okCount)}  blocked/failed: ${String(results.length - okCount)}\nlog: ${logPath}`,
  );
  if (okCount < results.length) {
    yield* Effect.fail(new VerifyError({ problems: results.length - okCount }));
  }
});

export type ApplyOptions = {
  readonly planPath: string;
  readonly records: string;
  readonly root: string;
  readonly yes: boolean;
};

const validateAll = Effect.fn("validateAll")(function* (
  planAbs: string,
  root: string,
  records: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const rows = yield* parsePlanTsv(yield* fs.readFileString(planAbs), planAbs);
  const ctx: ValidateContext = {
    recordsRoot: path.join(root, records),
    root,
    shadow: new Map(),
  };
  return yield* Effect.forEach(rows, (row) => validateRow(row, ctx));
});

/** Validate and optionally execute a plan TSV against `root`. */
export const runApply = Effect.fn("runApply")(function* (options: ApplyOptions) {
  const planAbs = yield* resolveCanonical(options.planPath);
  const checked = yield* validateAll(planAbs, options.root, options.records);
  const executable = checked.flatMap((item) => (item._tag === "Valid" ? [item.validated] : []));
  const blocked = checked.flatMap((item) =>
    item._tag === "Blocked" ? [{ problem: item.problem, row: item.row }] : [],
  );
  yield* Console.log(
    `\nrows: ${String(checked.length)}  executable: ${String(executable.length)}  blocked: ${String(blocked.length)}`,
  );
  yield* Effect.forEach(
    blocked,
    ({ problem, row }) =>
      Console.log(`BLOCKED  ${row.action}  ${row.src} -> ${row.dst}: ${problem}`),
    { discard: true },
  );
  if (!options.yes || (executable.length === 0 && blocked.length === 0)) {
    yield* Console.log(
      options.yes
        ? "\nnothing to apply."
        : "\ndry run: nothing changed. Re-run with --yes to apply.",
    );
    return;
  }
  yield* finishApply(planAbs, executable, blocked);
});
