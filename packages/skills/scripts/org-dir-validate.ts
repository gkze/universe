/**
 * Shadow filesystem validation for `org-dir` plan rows.
 */
import { allowsSuffix, hasExplicitMode, parseOctal } from "#org-dir-tsv";
import { err, isErr, ok } from "#org-dir-result";
import { isArchivePath, isInsideResolved } from "#org-dir-rules";
import { isSymlink, pathExists, resolveCanonical } from "#org-dir-guard";
import type { PlanRow } from "#org-dir-tsv";
import type { Result } from "#org-dir-result";
import path from "node:path";
import { realpath } from "node:fs/promises";

export type ValidatedChmodRow = {
  readonly action: "chmod";
  readonly mode: number;
  readonly row: PlanRow;
  readonly srcReal: string;
};

export type ValidatedTransferRow = {
  readonly action: "move" | "quarantine" | "extract";
  readonly dstReal: string;
  readonly mode: number | undefined;
  readonly row: PlanRow;
  readonly srcReal: string;
};

export type ValidatedRow = ValidatedChmodRow | ValidatedTransferRow;

export type RowValidation =
  | { readonly _tag: "Blocked"; readonly problem: string; readonly row: PlanRow }
  | { readonly _tag: "Valid"; readonly validated: ValidatedRow };

export type ShadowState = ReadonlyMap<string, boolean>;
export type ValidateContext = {
  readonly recordsRoot: string;
  readonly root: string;
  readonly shadow: ShadowState;
};
export type RowValidationStep = { readonly result: RowValidation; readonly shadow: ShadowState };

const setShadow = (shadow: ShadowState, key: string, value: boolean): ShadowState =>
  new Map([...shadow, [key, value]]);

const shadowExists = (shadow: ShadowState, target: string): Promise<boolean> => {
  const cached = shadow.get(target);
  return cached === undefined ? pathExists(target) : Promise.resolve(cached);
};

type DestCheck = {
  readonly ctx: ValidateContext;
  readonly dstReal: string;
  readonly row: PlanRow;
  readonly sep: string;
  readonly srcReal: string;
};

const checkDestRules = ({ ctx, dstReal, row, sep, srcReal }: DestCheck): string | undefined => {
  const hasMode = hasExplicitMode(row.mode);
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
      row.action !== "extract" && hasMode && parseOctal(row.mode) === undefined,
      `bad mode ${JSON.stringify(row.mode)}`,
    ],
  ];
  return checks.find(([failed]) => failed)?.[1];
};

const blocked = (row: PlanRow, problem: string): RowValidation => ({
  _tag: "Blocked",
  problem,
  row,
});

const blockedStep = (row: PlanRow, problem: string, shadow: ShadowState): RowValidationStep => ({
  result: blocked(row, problem),
  shadow,
});

const parseTransferMode = (row: PlanRow): number | undefined =>
  row.action !== "extract" && hasExplicitMode(row.mode) ? parseOctal(row.mode) : undefined;

const acceptTransfer = (
  row: PlanRow & { readonly action: "move" | "quarantine" | "extract" },
  shadow: ShadowState,
  paths: { readonly dstReal: string; readonly srcReal: string },
): RowValidationStep => {
  const withoutSrc = row.action === "extract" ? shadow : setShadow(shadow, paths.srcReal, false);
  return {
    result: {
      _tag: "Valid",
      validated: { action: row.action, ...paths, mode: parseTransferMode(row), row },
    },
    shadow: setShadow(withoutSrc, paths.dstReal, true),
  };
};

const validateDest = async (
  row: PlanRow & { readonly action: "move" | "quarantine" | "extract" },
  srcReal: string,
  ctx: ValidateContext,
): Promise<RowValidationStep> => {
  if (row.dst.length === 0 || !path.isAbsolute(row.dst)) {
    return blockedStep(
      row,
      row.dst.length === 0 ? "empty destination" : "destination is not absolute",
      ctx.shadow,
    );
  }
  const dstReal = await resolveCanonical(row.dst);
  const problem = checkDestRules({ ctx, dstReal, row, sep: path.sep, srcReal });
  if (problem !== undefined) {
    return blockedStep(row, problem, ctx.shadow);
  }
  if ((await shadowExists(ctx.shadow, dstReal)) && !allowsSuffix(row.reason)) {
    return blockedStep(row, "destination exists", ctx.shadow);
  }
  return acceptTransfer(row, ctx.shadow, { dstReal, srcReal });
};

const validateChmod = (row: PlanRow, srcReal: string): RowValidation => {
  if (row.dst.length > 0 && row.dst !== "-") {
    return blocked(row, "destination is not supported for chmod (use '-')");
  }
  const mode = parseOctal(row.mode);
  return mode === undefined
    ? blocked(row, `bad mode ${JSON.stringify(row.mode)}`)
    : { _tag: "Valid", validated: { action: "chmod", mode, row, srcReal } };
};

const stripTrailingSep = (filePath: string, sep: string): string => {
  const collapsed = filePath.replaceAll(/\/+/gu, sep);
  const trimmed = collapsed.replace(/\/+$/u, "");
  return trimmed.length === 0 && collapsed.startsWith(sep) ? sep : trimmed;
};

const matchesRoot = async (prefix: string, root: string): Promise<boolean> => {
  try {
    return (await realpath(prefix)) === root;
  } catch {
    return false;
  }
};

const segmentsUnderRoot = async (trimmedSrc: string, root: string): Promise<readonly string[]> => {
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
  const checks = await Promise.all(prefixes.map((prefix) => matchesRoot(prefix, root)));
  const match = prefixes.find((_prefix, idx) => checks[idx] === true);
  return match === undefined ? [] : splitSuffix(match);
};

const hasSymlinkUnderRoot = async (trimmedSrc: string, root: string): Promise<boolean> => {
  if (await isSymlink(trimmedSrc)) {
    return true;
  }
  const segments = await segmentsUnderRoot(trimmedSrc, root);
  const candidates = segments.map((_seg, idx) => path.join(root, ...segments.slice(0, idx + 1)));
  const flags = await Promise.all(candidates.map((candidate) => isSymlink(candidate)));
  return flags.includes(true);
};

const validateSource = async (
  row: PlanRow,
  ctx: ValidateContext,
): Promise<Result<string, RowValidation>> => {
  if (row.src.length === 0 || !path.isAbsolute(row.src)) {
    return err(blocked(row, row.src.length === 0 ? "empty source" : "source is not absolute"));
  }
  const trimmedSrc = stripTrailingSep(row.src, path.sep);
  if (await hasSymlinkUnderRoot(trimmedSrc, ctx.root)) {
    return err(blocked(row, "source is a symlink"));
  }
  const srcReal = await resolveCanonical(trimmedSrc);
  const inside = isInsideResolved(srcReal, ctx.root, path.sep);
  return !inside || !(await shadowExists(ctx.shadow, srcReal))
    ? err(blocked(row, inside ? "missing source" : "source outside the target root"))
    : ok(srcReal);
};

export const validateRow = async (
  row: PlanRow,
  ctx: ValidateContext,
): Promise<RowValidationStep> => {
  const srcResult = await validateSource(row, ctx);
  if (isErr(srcResult)) {
    return { result: srcResult.error, shadow: ctx.shadow };
  }
  const srcReal = srcResult.value;
  if (row.action === "chmod") {
    return { result: validateChmod(row, srcReal), shadow: ctx.shadow };
  }
  return validateDest({ ...row, action: row.action }, srcReal, ctx);
};
