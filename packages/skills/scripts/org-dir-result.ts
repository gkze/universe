/**
 * Typed Result helpers, pure collection combinators, and subprocess runner for
 * `org-dir`.
 */
import { once } from "node:events";
import { pathToFileURL } from "node:url";
import process from "node:process";
import { realpath } from "node:fs/promises";
import { spawn } from "node:child_process";
import { text as streamText } from "node:stream/consumers";

export type Result<Val, Err> =
  | { readonly _tag: "Ok"; readonly value: Val }
  | { readonly _tag: "Err"; readonly error: Err };

export const ok = <Val>(value: Val): Result<Val, never> => ({ _tag: "Ok", value });
export const okVoid: Result<void, never> = { _tag: "Ok", value: undefined };
export const err = <Err>(error: Err): Result<never, Err> => ({ _tag: "Err", error });
export const isOk = <Val, Err>(
  result: Result<Val, Err>,
): result is { readonly _tag: "Ok"; readonly value: Val } => result._tag === "Ok";
export const isErr = <Val, Err>(
  result: Result<Val, Err>,
): result is { readonly _tag: "Err"; readonly error: Err } => result._tag === "Err";

export type IoError = { readonly _tag: "IoError"; readonly message: string };

export const toErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const ioError = (error: unknown): IoError => ({
  _tag: "IoError",
  message: toErrorMessage(error),
});

export const errorCode = (error: unknown): string | undefined =>
  typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
    ? error.code
    : undefined;

export const fold = <Item, Acc>(
  items: readonly Item[],
  initial: Acc,
  step: (acc: Acc, item: Item, index: number) => Acc,
): Acc => {
  let acc = initial;
  for (const [index, item] of items.entries()) {
    acc = step(acc, item, index);
  }
  return acc;
};

export const groupBy = <Item, Key extends string>(
  items: readonly Item[],
  keyOf: (item: Item) => Key,
): ReadonlyMap<Key, readonly Item[]> => {
  const groups = new Map<Key, Item[]>();
  for (const item of items) {
    const key = keyOf(item);
    const bucket = groups.get(key);
    if (bucket === undefined) {
      groups.set(key, [item]);
    } else {
      bucket.push(item);
    }
  }
  return groups;
};

export const sumAll = (values: readonly number[]): number =>
  fold(values, 0, (acc, value) => acc + value);

export const writeLines = (lines: readonly string[]): void => {
  if (lines.length > 0) {
    process.stdout.write(`${lines.join("\n")}\n`);
  }
};

export const isMainModule = async (metaUrl: string): Promise<boolean> => {
  const [, entry] = process.argv;
  try {
    return entry !== undefined && metaUrl === pathToFileURL(await realpath(entry)).href;
  } catch {
    return false;
  }
};

export type CommandArgv = readonly [string, ...string[]];
export type SubprocessOutput = {
  readonly exitCode: number;
  readonly stderr: string;
  readonly stdout: string;
};
export type SubprocessOptions = {
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
};

export const runProcess = async (
  argv: CommandArgv,
  options: SubprocessOptions = {},
): Promise<Result<SubprocessOutput, IoError>> => {
  const [command, ...args] = argv;
  try {
    const child = spawn(command, args, {
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
      ...(options.env === undefined ? {} : { env: options.env }),
      stdio: ["ignore", "pipe", "pipe"],
    });
    const [stdout, stderr] = await Promise.all([
      child.stdout === null ? Promise.resolve("") : streamText(child.stdout),
      child.stderr === null ? Promise.resolve("") : streamText(child.stderr),
      once(child, "close"),
    ]);
    return ok({ exitCode: child.exitCode ?? 1, stderr, stdout });
  } catch (error) {
    return err(ioError(error));
  }
};

export const execOutput = async (
  argv: CommandArgv,
  options: SubprocessOptions = {},
): Promise<Result<string, IoError>> => {
  const result = await runProcess(argv, options);
  if (isErr(result)) {
    return result;
  }
  if (result.value.exitCode !== 0) {
    const detail = result.value.stderr.trim() || `exit code ${String(result.value.exitCode)}`;
    return err({ _tag: "IoError", message: `${argv[0]} failed: ${detail}` });
  }
  return ok(result.value.stdout);
};
