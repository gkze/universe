#!/usr/bin/env node
/**
 * Deterministic plumbing CLI for the `org-dir` Agent Skill.
 */
import { DEFAULT_DEPTH, RECORDS_DEFAULT } from "#org-dir-rules";
import { err, isErr, isMainModule, ok, okVoid, toErrorMessage, writeLines } from "#org-dir-result";
import { printHeader, runInventory } from "#org-dir-scan";
import { runDupes, runVersions } from "#org-dir-dupes";
import type { GuardOptions } from "#org-dir-guard";
import type { ParseArgsOptionsConfig } from "node:util";
import type { Result } from "#org-dir-result";
import { guardRoot } from "#org-dir-guard";
import { parseArgs } from "node:util";
import process from "node:process";
import { runApply } from "#org-dir-plan";
import { runVerify } from "#org-dir-verify";

type CliFailure = { readonly message: string };
type SubcommandHandler = (argv: readonly string[]) => Promise<Result<void, CliFailure>>;
type ParsedValues = Readonly<Record<string, unknown>>;
type ParsedSubcommand = { readonly target: string; readonly values: ParsedValues };

const USAGE = [
  "Usage: org-dir <command> <target> [options]",
  "",
  "Deterministic plumbing for the org-dir skill.",
  "",
  "Commands:",
  "  guard     <target> [--records NAME] [--allow-synced] [--allow-project]",
  "  inventory <target> [--depth N] [--records NAME] [--allow-synced] [--allow-project]",
  "  dupes     <target> [--min-size N] [--include-records] [--records NAME] [--allow-synced]",
  "  versions  <target> [--include-records] [--records NAME] [--allow-synced]",
  "  apply     <target> --plan <path> [--yes] [--records NAME] [--allow-synced] [--allow-project]",
  "  verify    <target> --plan <path>",
].join("\n");

const sharedFlagDefs: ParseArgsOptionsConfig = {
  "allow-project": { default: false, type: "boolean" },
  "allow-synced": { default: false, type: "boolean" },
  records: { default: RECORDS_DEFAULT, type: "string" },
};

const readOnlyFlagDefs: ParseArgsOptionsConfig = {
  "allow-synced": { default: false, type: "boolean" },
  "include-records": { default: false, type: "boolean" },
  records: { default: RECORDS_DEFAULT, type: "string" },
};

const flagBool = (values: ParsedValues, name: string): boolean => values[name] === true;
const flagStr = (values: ParsedValues, name: string): string | undefined => {
  const value = values[name];
  return typeof value === "string" ? value : undefined;
};
const flagRecords = (values: ParsedValues): string => flagStr(values, "records") ?? RECORDS_DEFAULT;

const parseIntFlag = (
  raw: string | undefined,
  fallback: number,
  name: string,
): Result<number, CliFailure> => {
  if (raw === undefined) {
    return ok(fallback);
  }
  const parsed = Math.trunc(Number(raw));
  return /^\d+$/u.test(raw) && Number.isSafeInteger(parsed)
    ? ok(parsed)
    : err({ message: `--${name} must be a non-negative integer, got ${JSON.stringify(raw)}` });
};

const parseSubcommand = (
  argv: readonly string[],
  options: ParseArgsOptionsConfig,
): Result<ParsedSubcommand, CliFailure> => {
  try {
    const { positionals, values } = parseArgs({
      allowPositionals: true,
      args: [...argv],
      options,
      strict: true,
    });
    const [target, extra] = positionals;
    if (target === undefined) {
      return err({ message: "missing required <target> directory argument" });
    }
    if (extra !== undefined) {
      return err({ message: `unexpected positional argument: ${extra}` });
    }
    return ok({ target, values });
  } catch (error) {
    return err({ message: toErrorMessage(error) });
  }
};

const guardOptionsOf = (values: ParsedValues): GuardOptions => ({
  allowProject: flagBool(values, "allow-project"),
  allowSynced: flagBool(values, "allow-synced"),
  records: flagRecords(values),
});

const guardAndHeader = async (
  target: string,
  options: GuardOptions,
): Promise<Result<string, CliFailure>> => {
  const guarded = await guardRoot(target, options);
  if (isErr(guarded)) {
    return guarded;
  }
  await printHeader(guarded.value.root, options.records, guarded.value.warnings);
  return ok(guarded.value.root);
};

const handleGuard: SubcommandHandler = async (argv) => {
  const parsed = parseSubcommand(argv, sharedFlagDefs);
  if (isErr(parsed)) {
    return parsed;
  }
  const root = await guardAndHeader(parsed.value.target, guardOptionsOf(parsed.value.values));
  if (isErr(root)) {
    return root;
  }
  writeLines(["ok: safe to organize"]);
  return okVoid;
};

const guardReadOnly = async (
  target: string,
  values: ParsedValues,
): Promise<Result<{ readonly records: string; readonly root: string }, CliFailure>> => {
  const records = flagRecords(values);
  const guarded = await guardRoot(target, {
    allowProject: true,
    allowSynced: flagBool(values, "allow-synced"),
    records,
  });
  return isErr(guarded) ? guarded : ok({ records, root: guarded.value.root });
};

const runInventoryParsed = async (
  target: string,
  values: ParsedValues,
  depth: number,
): Promise<Result<void, CliFailure>> => {
  const root = await guardAndHeader(target, guardOptionsOf(values));
  if (isErr(root)) {
    return root;
  }
  await runInventory(root.value, flagRecords(values), depth);
  return okVoid;
};

const handleInventory: SubcommandHandler = (argv) => {
  const parsed = parseSubcommand(argv, { ...sharedFlagDefs, depth: { type: "string" } });
  if (isErr(parsed)) {
    return Promise.resolve(parsed);
  }
  const depth = parseIntFlag(flagStr(parsed.value.values, "depth"), DEFAULT_DEPTH, "depth");
  return isErr(depth)
    ? Promise.resolve(depth)
    : runInventoryParsed(parsed.value.target, parsed.value.values, depth.value);
};

const runDupesParsed = async (
  target: string,
  values: ParsedValues,
  minSize: number,
): Promise<Result<void, CliFailure>> => {
  const guarded = await guardReadOnly(target, values);
  if (isErr(guarded)) {
    return guarded;
  }
  await runDupes({
    includeRecords: flagBool(values, "include-records"),
    minSize,
    ...guarded.value,
  });
  return okVoid;
};

const handleDupes: SubcommandHandler = (argv) => {
  const parsed = parseSubcommand(argv, { ...readOnlyFlagDefs, "min-size": { type: "string" } });
  if (isErr(parsed)) {
    return Promise.resolve(parsed);
  }
  const minSize = parseIntFlag(flagStr(parsed.value.values, "min-size"), 1, "min-size");
  return isErr(minSize)
    ? Promise.resolve(minSize)
    : runDupesParsed(parsed.value.target, parsed.value.values, minSize.value);
};

const handleVersions: SubcommandHandler = async (argv) => {
  const parsed = parseSubcommand(argv, readOnlyFlagDefs);
  if (isErr(parsed)) {
    return parsed;
  }
  const guarded = await guardReadOnly(parsed.value.target, parsed.value.values);
  if (isErr(guarded)) {
    return guarded;
  }
  await runVersions({
    includeRecords: flagBool(parsed.value.values, "include-records"),
    ...guarded.value,
  });
  return okVoid;
};

const handleApply: SubcommandHandler = async (argv) => {
  const parsed = parseSubcommand(argv, {
    ...sharedFlagDefs,
    plan: { type: "string" },
    yes: { default: false, type: "boolean" },
  });
  if (isErr(parsed)) {
    return parsed;
  }
  const { target, values } = parsed.value;
  const planPath = flagStr(values, "plan");
  if (planPath === undefined || planPath.length === 0) {
    return err({ message: "missing required --plan <path> option" });
  }
  const options = guardOptionsOf(values);
  const root = await guardAndHeader(target, options);
  return isErr(root)
    ? root
    : runApply({
        planPath,
        records: options.records,
        root: root.value,
        yes: flagBool(values, "yes"),
      });
};

const handleVerify: SubcommandHandler = (argv) => {
  const parsed = parseSubcommand(argv, { plan: { type: "string" } });
  if (isErr(parsed)) {
    return Promise.resolve(parsed);
  }
  const planPath = flagStr(parsed.value.values, "plan");
  if (planPath === undefined || planPath.length === 0) {
    return Promise.resolve(err({ message: "missing required --plan <path> option" }));
  }
  return runVerify(parsed.value.target, planPath);
};

const SUBCOMMANDS: Readonly<Record<string, SubcommandHandler>> = {
  apply: handleApply,
  dupes: handleDupes,
  guard: handleGuard,
  inventory: handleInventory,
  verify: handleVerify,
  versions: handleVersions,
};

const dispatchSubcommand = async (
  handler: SubcommandHandler,
  rest: readonly string[],
): Promise<number> => {
  const outcome = await handler(rest);
  if (isErr(outcome)) {
    process.stderr.write(`${outcome.error.message}\n`);
    return 1;
  }
  return 0;
};

const runCli = (argv: readonly string[]): Promise<number> => {
  const [subcommand, ...rest] = argv;
  if (subcommand === undefined || subcommand === "-h" || subcommand === "--help") {
    writeLines([USAGE]);
    return Promise.resolve(0);
  }
  const handler = SUBCOMMANDS[subcommand];
  if (handler === undefined) {
    process.stderr.write(`org-dir: unknown command ${JSON.stringify(subcommand)}\n`);
    return Promise.resolve(1);
  }
  return dispatchSubcommand(handler, rest);
};

if (await isMainModule(import.meta.url)) {
  const ARG_START = 2;
  process.exitCode = await runCli(process.argv.slice(ARG_START));
}
