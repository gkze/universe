/** Plan TSV parsing and shadow validation for `org-dir`. */
import { Effect, FileSystem, Option, Path, Schema } from "effect";
import { OCTAL_RADIX, TSV_EXT_LENGTH, isArchivePath, isInsideResolved } from "#org-dir-rules";
import { isSymlink, pathExists, resolveCanonical } from "#org-dir-guard";

export const PLAN_COLUMNS = ["action", "src", "dst", "reason", "mode"] as const;
export const PlanActionSchema = Schema.Literals(["move", "quarantine", "extract", "chmod"]);
const FIRST_DATA_LINE = 2;

const PlanRowSchema = Schema.Struct({
  action: PlanActionSchema,
  dst: Schema.String,
  mode: Schema.String,
  reason: Schema.String,
  src: Schema.String,
});

export type PlanAction = typeof PlanActionSchema.Type;
export type PlanRow = typeof PlanRowSchema.Type;

export type ValidatedChmodRow = {
  readonly action: "chmod";
  readonly mode: number;
  readonly row: PlanRow;
  readonly srcReal: string;
};

export type ValidatedTransferRow = {
  readonly action: "move" | "quarantine" | "extract";
  readonly dstReal: string;
  readonly mode: Option.Option<number>;
  readonly row: PlanRow;
  readonly srcReal: string;
};

export type ValidatedRow = ValidatedChmodRow | ValidatedTransferRow;

export type RowValidation =
  | { readonly _tag: "Blocked"; readonly problem: string; readonly row: PlanRow }
  | { readonly _tag: "Valid"; readonly validated: ValidatedRow };

/** Tagged error raised when a plan TSV or applied log is malformed or missing. */
export class PlanError extends Schema.TaggedError<PlanError>()("PlanError", {
  detail: Schema.String,
}) {
  public override get message(): string {
    return this.detail;
  }
}

/** Tagged error raised when apply or verify encounters failures or mismatches. */
export class VerifyError extends Schema.TaggedError<VerifyError>()("VerifyError", {
  problems: Schema.Int,
}) {
  public override get message(): string {
    return `${String(this.problems)} problem(s) found.`;
  }
}

export const parseOctal = (mode: string): Option.Option<number> =>
  /^[0-7]{3,4}$/u.test(mode) ? Option.some(Number.parseInt(mode, OCTAL_RADIX)) : Option.none();

export const appliedLogPath = (planPath: string): string =>
  planPath.endsWith(".tsv")
    ? `${planPath.slice(0, -TSV_EXT_LENGTH)}.applied.tsv`
    : `${planPath}.applied.tsv`;

const readCell = (parts: readonly string[], pos: number | undefined): string =>
  pos === undefined ? "" : (parts[pos] ?? "").trim();

type TsvTableOptions<Row> = {
  readonly columns: readonly string[];
  readonly content: string;
  readonly label: string;
  readonly schema: Schema.Decoder<Row>;
};

/**
 * Parse a tab-separated table with required header columns and decode each row with `schema`.
 * @param options - Columns, raw TSV content, error label, and row schema.
 * @returns Decoded rows.
 */
export const parseTsvTable = <Row>(
  options: TsvTableOptions<Row>,
): Effect.Effect<readonly Row[], PlanError> =>
  Effect.gen(function* () {
    const rawLines = options.content.split(/\r?\n/u);
    const headers = (rawLines[0] ?? "").split("\t").map((cell) => cell.trim());
    const missing = options.columns.filter((col) => !headers.includes(col));
    if (missing.length > 0) {
      return yield* Effect.fail(
        new PlanError({ detail: `${options.label} missing columns: ${missing.join(", ")}` }),
      );
    }
    const index = new Map(headers.map((name, pos) => [name, pos]));
    const decode = Schema.decodeUnknownEffect(options.schema);
    const dataLines = rawLines
      .slice(1)
      .map((text, offset) => ({ line: offset + FIRST_DATA_LINE, text }))
      .filter(({ text }) => text.trim().length > 0);
    const rowError = (line: number, detail: string) =>
      new PlanError({ detail: `${options.label} row ${String(line)}: ${detail}` });
    return yield* Effect.forEach(dataLines, ({ line, text }) => {
      const parts = text.split("\t");
      if (parts.length !== headers.length) {
        return Effect.fail(
          rowError(line, `expected ${String(headers.length)} columns, got ${String(parts.length)}`),
        );
      }
      const raw = Object.fromEntries(
        options.columns.map((col) => [col, readCell(parts, index.get(col))]),
      );
      return decode(raw).pipe(Effect.mapError((error) => rowError(line, String(error))));
    });
  });

export const parsePlanTsv = (
  content: string,
  planPath: string,
): Effect.Effect<readonly PlanRow[], PlanError> =>
  parseTsvTable({
    columns: PLAN_COLUMNS,
    content,
    label: `plan ${planPath}`,
    schema: PlanRowSchema,
  });

export type ShadowState = Map<string, boolean>;
export type ValidateContext = {
  readonly recordsRoot: string;
  readonly root: string;
  readonly shadow: ShadowState;
};

const shadowExists = (shadow: ShadowState, target: string) => {
  const known = shadow.get(target);
  return known === undefined ? pathExists(target) : Effect.succeed(known);
};

type DestCheck = {
  readonly ctx: ValidateContext;
  readonly dstReal: string;
  readonly row: PlanRow;
  readonly sep: string;
  readonly srcReal: string;
};

const checkDestRules = ({ ctx, dstReal, row, sep, srcReal }: DestCheck): Option.Option<string> => {
  const hasMode = row.mode.length > 0 && row.mode !== "-";
  const strictlyInside = (child: string, parent: string) =>
    child !== parent && isInsideResolved(child, parent, sep);
  const checks: readonly (readonly [boolean, string])[] = [
    [!strictlyInside(dstReal, ctx.root), "destination outside the target root"],
    [
      row.action === "quarantine" && !strictlyInside(dstReal, ctx.recordsRoot),
      `quarantine destination outside ${ctx.recordsRoot}`,
    ],
    [dstReal === srcReal || isInsideResolved(dstReal, srcReal, sep), "destination inside source"],
    [
      row.action === "extract" && !isArchivePath(srcReal),
      `unsupported archive type for ${srcReal}`,
    ],
    [row.action === "extract" && hasMode, "mode is not supported for extract"],
    [
      row.action !== "extract" && hasMode && Option.isNone(parseOctal(row.mode)),
      `bad mode ${JSON.stringify(row.mode)}`,
    ],
  ];
  const hit = checks.find(([failed]) => failed);
  return hit === undefined ? Option.none() : Option.some(hit[1]);
};

const blocked = (row: PlanRow, problem: string): RowValidation => ({
  _tag: "Blocked",
  problem,
  row,
});

const parseTransferMode = (row: PlanRow): Option.Option<number> =>
  row.action !== "extract" && row.mode.length > 0 && row.mode !== "-"
    ? parseOctal(row.mode)
    : Option.none<number>();

const acceptTransfer = (
  row: PlanRow & { readonly action: "move" | "quarantine" | "extract" },
  shadow: ShadowState,
  paths: { readonly dstReal: string; readonly srcReal: string },
): RowValidation => {
  if (row.action !== "extract") {
    shadow.set(paths.srcReal, false);
  }
  shadow.set(paths.dstReal, true);
  return {
    _tag: "Valid",
    validated: { action: row.action, ...paths, mode: parseTransferMode(row), row },
  };
};

const validateDest = Effect.fn("validateDest")(function* (
  row: PlanRow & { readonly action: "move" | "quarantine" | "extract" },
  srcReal: string,
  ctx: ValidateContext,
) {
  const path = yield* Path.Path;
  if (row.dst.length === 0 || !path.isAbsolute(row.dst)) {
    return blocked(row, row.dst.length === 0 ? "empty destination" : "destination is not absolute");
  }
  const dstReal = yield* resolveCanonical(row.dst);
  const problem = checkDestRules({ ctx, dstReal, row, sep: path.sep, srcReal });
  if (Option.isSome(problem)) {
    return blocked(row, problem.value);
  }
  if ((yield* shadowExists(ctx.shadow, dstReal)) && !row.reason.trimEnd().endsWith("[suffix]")) {
    return blocked(row, "destination exists");
  }
  return acceptTransfer(row, ctx.shadow, { dstReal, srcReal });
});

const validateChmod = (row: PlanRow, srcReal: string): RowValidation =>
  Option.match(parseOctal(row.mode), {
    onNone: () => blocked(row, `bad mode ${JSON.stringify(row.mode)}`),
    onSome: (mode) => ({
      _tag: "Valid",
      validated: { action: "chmod", mode, row, srcReal },
    }),
  });

const stripTrailingSep = (filePath: string, sep: string): string => {
  const collapsed = filePath.replaceAll(/\/+/gu, sep);
  const trimmed = collapsed.replace(/\/+$/u, "");
  return trimmed.length === 0 && collapsed.startsWith(sep) ? sep : trimmed;
};

const segmentsUnderRoot = Effect.fn("segmentsUnderRoot")(function* (
  trimmedSrc: string,
  root: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const splitSuffix = (prefix: string) =>
    trimmedSrc
      .slice(prefix.length)
      .split(path.sep)
      .filter((seg) => seg.length > 0 && seg !== ".");
  if (isInsideResolved(trimmedSrc, root, path.sep)) {
    return splitSuffix(root);
  }
  const parts = trimmedSrc.split(path.sep).filter((seg) => seg.length > 0);
  const prefixes = parts.map(
    (_part, idx) => `${path.sep}${parts.slice(0, idx + 1).join(path.sep)}`,
  );
  const match = yield* Effect.findFirst(prefixes, (prefix) =>
    fs.realPath(prefix).pipe(
      Effect.map((resolved) => resolved === root),
      Effect.catch(() => Effect.succeed(false)),
    ),
  );
  return Option.match(match, { onNone: (): readonly string[] => [], onSome: splitSuffix });
});

const hasSymlinkUnderRoot = Effect.fn("hasSymlinkUnderRoot")(function* (
  trimmedSrc: string,
  root: string,
) {
  const path = yield* Path.Path;
  if (yield* isSymlink(trimmedSrc)) {
    return true;
  }
  const segments = yield* segmentsUnderRoot(trimmedSrc, root);
  const candidates = segments.map((_seg, idx) => path.join(root, ...segments.slice(0, idx + 1)));
  return Option.isSome(yield* Effect.findFirst(candidates, (candidate) => isSymlink(candidate)));
});

const validateSource = Effect.fn("validateSource")(function* (row: PlanRow, ctx: ValidateContext) {
  const path = yield* Path.Path;
  if (row.src.length === 0 || !path.isAbsolute(row.src)) {
    return blocked(row, row.src.length === 0 ? "empty source" : "source is not absolute");
  }
  const trimmedSrc = stripTrailingSep(row.src, path.sep);
  if (yield* hasSymlinkUnderRoot(trimmedSrc, ctx.root)) {
    return blocked(row, "source is a symlink");
  }
  const srcReal = yield* resolveCanonical(trimmedSrc);
  const inside = isInsideResolved(srcReal, ctx.root, path.sep);
  return !inside || !(yield* shadowExists(ctx.shadow, srcReal))
    ? blocked(row, inside ? "missing source" : "source outside the target root")
    : srcReal;
});

/** Validate one plan row against the virtual shadow filesystem. */
export const validateRow = Effect.fn("validateRow")(function* (row: PlanRow, ctx: ValidateContext) {
  const src = yield* validateSource(row, ctx);
  if (typeof src !== "string") {
    return src;
  }
  return row.action === "chmod"
    ? validateChmod(row, src)
    : yield* validateDest({ ...row, action: row.action }, src, ctx);
});
