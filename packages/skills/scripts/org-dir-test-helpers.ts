/**
 * Shared CLI and fixture helpers for `org-dir` tests.
 */
import { isErr, runProcess } from "#org-dir-result";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { PLAN_COLUMNS } from "#org-dir-tsv";
import os from "node:os";
import path from "node:path";
import process from "node:process";

export const PLAN_HEADER = PLAN_COLUMNS.join("\t");

export const writeFixtureFile = async (filePath: string, content: string): Promise<string> => {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content, "utf8");
  return filePath;
};

export const withTempDir = async <Out>(fn: (dir: string) => Promise<Out>): Promise<Out> => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "org-dir-test-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
};

export const cli = async (
  args: readonly string[],
  env?: Readonly<Record<string, string>>,
): Promise<{
  readonly exitCode: number;
  readonly out: string;
  readonly stderr: string;
  readonly stdout: string;
}> => {
  const script = path.join(import.meta.dirname, "org-dir.ts");
  const result = await runProcess([process.execPath, script, ...args], {
    env: env === undefined ? process.env : { ...process.env, ...env },
  });
  if (isErr(result)) {
    return { exitCode: 1, out: result.error.message, stderr: result.error.message, stdout: "" };
  }
  const { exitCode, stderr, stdout } = result.value;
  return { exitCode, out: `${stdout}${stderr}`, stderr, stdout };
};

export const writePlan = (root: string, rows: readonly string[]): Promise<string> => {
  const planFile = path.join(root, ".org-dir", "2026-12-05", "moves.tsv");
  return writeFixtureFile(planFile, [PLAN_HEADER, ...rows].join("\n"));
};
