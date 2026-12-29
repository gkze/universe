/**
 * Archive inspection, safety checks, and extraction port for `org-dir`.
 */
import type { CommandArgv, IoError, Result } from "#org-dir-result";
import { err, execOutput, ioError, isErr, ok, okVoid } from "#org-dir-result";
import { mkdtemp, rename, rm } from "node:fs/promises";
import type { PlanError } from "#org-dir-tsv";
import { isInsideResolved } from "#org-dir-rules";
import path from "node:path";
import { pathExists } from "#org-dir-guard";
import { planError } from "#org-dir-tsv";

const WINDOWS_DRIVE_RE = /^[a-zA-Z]:/u;
const SAFE_ARCHIVE_ENTRY_RE = /^[-d]/u;
const ZIP_MIN_LINES = 3;
const ZIP_HEADER_LINES = 2;
const ZIP_TRAILER_LINES = 1;

export type ArchiveFormat = "zip" | "tar";
export type ArchiveToolError = IoError | PlanError;
export type CommandRunner = (argv: CommandArgv) => Promise<Result<string, IoError>>;

type ArchiveFormatSpec = {
  readonly extractArgv: (archive: string, staging: string) => CommandArgv;
  readonly listArgv: (archive: string) => CommandArgv;
  readonly namesArgv: (archive: string) => CommandArgv;
  readonly stripListing: (nonEmpty: readonly string[]) => readonly string[];
};

const ARCHIVE_FORMATS: Readonly<Record<ArchiveFormat, ArchiveFormatSpec>> = {
  tar: {
    extractArgv: (archive, staging) => ["tar", "-xf", archive, "-C", staging],
    listArgv: (archive) => ["tar", "-tvf", archive],
    namesArgv: (archive) => ["tar", "-tf", archive],
    stripListing: (nonEmpty) => nonEmpty,
  },
  zip: {
    extractArgv: (archive, staging) => ["unzip", "-q", "-n", archive, "-d", staging],
    listArgv: (archive) => ["unzip", "-Z", archive],
    namesArgv: (archive) => ["unzip", "-Z1", archive],
    stripListing: (nonEmpty) => {
      const hasZipHeader =
        nonEmpty.length >= ZIP_MIN_LINES &&
        (nonEmpty[0]?.startsWith("Archive:") ?? false) &&
        (nonEmpty[1]?.startsWith("Zip file size:") ?? false);
      return hasZipHeader
        ? nonEmpty.slice(ZIP_HEADER_LINES, nonEmpty.length - ZIP_TRAILER_LINES)
        : nonEmpty;
    },
  },
};

export const archiveFormatOf = (archive: string): ArchiveFormat =>
  archive.toLowerCase().endsWith(".zip") ? "zip" : "tar";

/** Port for inspecting and extracting supported archive formats. */
export type ArchiveTool = {
  readonly extract: (
    archive: string,
    staging: string,
    format: ArchiveFormat,
  ) => Promise<Result<void, IoError>>;
  readonly listEntries: (
    archive: string,
    format: ArchiveFormat,
  ) => Promise<Result<readonly string[], IoError>>;
  readonly listNames: (
    archive: string,
    format: ArchiveFormat,
  ) => Promise<Result<readonly string[], IoError>>;
};

export const createArchiveTool = (run: CommandRunner): ArchiveTool => ({
  extract: async (archive, staging, format) => {
    const out = await run(ARCHIVE_FORMATS[format].extractArgv(archive, staging));
    return isErr(out) ? out : okVoid;
  },
  listEntries: async (archive, format) => {
    const out = await run(ARCHIVE_FORMATS[format].listArgv(archive));
    return isErr(out) ? out : ok(out.value.split(/\r?\n/u));
  },
  listNames: async (archive, format) => {
    const out = await run(ARCHIVE_FORMATS[format].namesArgv(archive));
    return isErr(out) ? out : ok(out.value.split(/\r?\n/u).filter((line) => line.length > 0));
  },
});

export const nodeArchiveTool: ArchiveTool = createArchiveTool(execOutput);

export const validateArchiveMembers = (
  members: readonly string[],
  destination: string,
): Result<void, PlanError> => {
  const destResolved = path.resolve(destination);
  const bad = members.find(
    (member) =>
      member.startsWith("/") ||
      member.startsWith("\\") ||
      WINDOWS_DRIVE_RE.test(member) ||
      member.split(/[/\\]/u).includes("..") ||
      !isInsideResolved(path.resolve(destResolved, member), destResolved, path.sep),
  );
  return bad === undefined
    ? okVoid
    : err(planError(`unsafe archive member path: ${JSON.stringify(bad)}`));
};

export const archiveEntryLines = (
  listing: readonly string[],
  format: ArchiveFormat,
): readonly string[] =>
  ARCHIVE_FORMATS[format].stripListing(listing.filter((line) => line.length > 0));

export type InspectArchiveTarget = {
  readonly archive: string;
  readonly destination: string;
  readonly format: ArchiveFormat;
};

const inspectEntryTypes = async (
  target: InspectArchiveTarget,
  tool: ArchiveTool,
): Promise<Result<void, ArchiveToolError>> => {
  const listing = await tool.listEntries(target.archive, target.format);
  if (isErr(listing)) {
    return listing;
  }
  const entries = archiveEntryLines(listing.value, target.format);
  return entries.some((line) => !SAFE_ARCHIVE_ENTRY_RE.test(line))
    ? err(planError(`archive contains unsupported entry type: ${target.archive}`))
    : okVoid;
};

export const inspectArchive = async (
  target: InspectArchiveTarget,
  tool: ArchiveTool = nodeArchiveTool,
): Promise<Result<void, ArchiveToolError>> => {
  const names = await tool.listNames(target.archive, target.format);
  if (isErr(names)) {
    return names;
  }
  const checked = validateArchiveMembers(names.value, target.destination);
  return isErr(checked) ? checked : inspectEntryTypes(target, tool);
};

const cleanupStaging = async (staging: string): Promise<IoError | undefined> => {
  try {
    await rm(staging, { force: true, recursive: true });
    return undefined;
  } catch (error) {
    return ioError(error);
  }
};

const withCleanupFailure = (
  primary: ArchiveToolError,
  staging: string,
  cleanupErr: IoError | undefined,
): ArchiveToolError => {
  if (cleanupErr === undefined) {
    return primary;
  }
  const message = `${primary.message}; cleanup of staging dir ${staging} failed: ${cleanupErr.message}`;
  return primary._tag === "PlanError" ? planError(message) : { _tag: "IoError", message };
};

const extractIntoStaging = async (
  target: InspectArchiveTarget,
  staging: string,
  tool: ArchiveTool,
): Promise<Result<void, ArchiveToolError>> => {
  const extracted = await tool.extract(target.archive, staging, target.format);
  if (isErr(extracted)) {
    const cleanupErr = await cleanupStaging(staging);
    return err(withCleanupFailure(extracted.error, staging, cleanupErr));
  }
  try {
    await rename(staging, target.destination);
    return okVoid;
  } catch (error) {
    const cleanupErr = await cleanupStaging(staging);
    return err(withCleanupFailure(ioError(error), staging, cleanupErr));
  }
};

export const extractArchive = async (
  archive: string,
  destination: string,
  tool: ArchiveTool = nodeArchiveTool,
): Promise<Result<void, ArchiveToolError>> => {
  if (await pathExists(destination)) {
    return err(planError(`extract destination already exists: ${destination}`));
  }
  const target: InspectArchiveTarget = { archive, destination, format: archiveFormatOf(archive) };
  const inspected = await inspectArchive(target, tool);
  if (isErr(inspected)) {
    return inspected;
  }
  try {
    const staging = await mkdtemp(
      path.join(path.dirname(destination), `.${path.basename(destination)}.extract.`),
    );
    return await extractIntoStaging(target, staging, tool);
  } catch (error) {
    return err(ioError(error));
  }
};
