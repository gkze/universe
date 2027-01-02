#!/usr/bin/env node
/**
 * PreToolUse hook that blocks heavy local compilation and benchmarks on hosts
 * listed in GUARD_OFFLOAD_HOSTS unless ALLOW_LOCAL_COMPUTE=1 is set.
 *
 * Usage: guard-local-compute [--harness claude|agy]
 */
import { hostname } from "node:os";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import process from "node:process";
import { realpath } from "node:fs/promises";
import { text as streamText } from "node:stream/consumers";

export type Harness = "claude" | "agy";

export type Evaluation = {
  readonly blocked: boolean;
  readonly reason: string;
};

const heavyLocalPatterns: readonly { readonly label: string; readonly pattern: RegExp }[] = [
  { label: "cargo bench", pattern: /^cargo\s+(?:\+\S+\s+)?bench\b/u },
  {
    label: "cargo release build/test",
    pattern:
      /^cargo\s+(?:\+\S+\s+)?(?:build|test|run|check|clippy)\b[^\n;&|]*(?:--release\b|--profile(?:=|\s+)release\b)/u,
  },
  {
    label: "swift release build/test",
    pattern:
      /^swift\s+(?:build|test)\b[^\n;&|]*(?:-c\s+release\b|--configuration(?:=|\s+)release\b)/u,
  },
  { label: "xcodebuild", pattern: /^xcodebuild\b/u },
];

const remotePrefix = /^(?:ssh|mosh|rex|tailscale\s+ssh)\b/u;
const inlineAllow = /\bALLOW_LOCAL_COMPUTE=1\b/u;
const envAssignment = /^[A-Za-z_][A-Za-z0-9_]*=\S*\s+/u;
const wrapperPrefix = /^(?:env|time|nice)\b(?:\s+(?:-\S+|\d+|[A-Za-z_][A-Za-z0-9_]*=\S*))*\s+/u;

const shortHost = (name: string): string => (name.split(".")[0] ?? name).toLowerCase();

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

export const extractCommand = (payload: unknown): string => {
  if (!isRecord(payload)) return "";

  const input = isRecord(payload["tool_input"]) ? payload["tool_input"] : payload;
  const candidate = input["command"] ?? input["CommandLine"] ?? input["cmd"];
  return typeof candidate === "string" ? candidate : "";
};

type Quote = "'" | '"' | undefined;

type ScanState = {
  readonly segments: readonly string[];
  readonly current: string;
  readonly quote: Quote;
  readonly escapeNext: boolean;
  readonly skipNext: boolean;
};

type ScanContext = {
  readonly command: string;
  readonly index: number;
  readonly char: string;
};

const initialScanState: ScanState = {
  segments: [],
  current: "",
  quote: undefined,
  escapeNext: false,
  skipNext: false,
};

const appendChar = (state: ScanState, char: string): ScanState => ({
  ...state,
  current: state.current + char,
});

const flushSegment = (state: ScanState): ScanState => {
  const trimmed = state.current.trim();
  const segments = trimmed.length > 0 ? [...state.segments, trimmed] : state.segments;
  return { ...state, current: "", segments };
};

const isSeparator = (char: string): boolean =>
  char === "\n" || char === "\r" || char === ";" || char === "(" || char === ")" || char === "`";

const scanQuoted = (state: ScanState, char: string): ScanState => {
  if (state.quote === '"' && char === "\\") return { ...appendChar(state, char), escapeNext: true };
  if (char === state.quote) return { ...appendChar(state, char), quote: undefined };
  return appendChar(state, char);
};

const scanOperator = (state: ScanState, context: ScanContext): ScanState => {
  if (context.char !== "&" && context.char !== "|") return appendChar(state, context.char);
  const repeated = context.command.charAt(context.index + 1) === context.char;
  return { ...flushSegment(state), skipNext: repeated };
};

const scanUnquoted = (state: ScanState, context: ScanContext): ScanState => {
  if (context.char === "\\") return { ...appendChar(state, context.char), escapeNext: true };
  if (context.char === "'" || context.char === '"')
    return { ...appendChar(state, context.char), quote: context.char };
  if (isSeparator(context.char)) return flushSegment(state);
  return scanOperator(state, context);
};

const scanChar = (state: ScanState, context: ScanContext): ScanState => {
  if (state.skipNext) return { ...state, skipNext: false };
  if (state.escapeNext) return { ...appendChar(state, context.char), escapeNext: false };
  if (state.quote !== undefined) return scanQuoted(state, context.char);
  return scanUnquoted(state, context);
};

const splitCommands = (command: string): readonly string[] => {
  let state = initialScanState;
  for (let index = 0; index < command.length; index += 1) {
    const char = command.charAt(index);
    state = scanChar(state, { char, command, index });
  }
  return flushSegment(state).segments;
};

const stripCommandPrefixes = (segment: string): string => {
  let current = segment.trim();
  for (;;) {
    const next = current.replace(envAssignment, "").replace(wrapperPrefix, "").trimStart();
    if (next === current) return current;
    current = next;
  }
};

const normalizedSegments = (command: string): readonly string[] =>
  splitCommands(command)
    .map((segment) => stripCommandPrefixes(segment))
    .filter((segment) => !remotePrefix.test(segment));

const findHeavyPattern = (
  command: string,
): { readonly label: string; readonly pattern: RegExp } | undefined => {
  const segments = normalizedSegments(command);
  return heavyLocalPatterns.find(({ pattern }) =>
    segments.some((segment) => pattern.test(segment)),
  );
};

export const evaluateCommand = (
  command: string,
  env: Readonly<Record<string, string | undefined>>,
  host: string,
): Evaluation => {
  if (env["ALLOW_LOCAL_COMPUTE"] === "1" || inlineAllow.test(command))
    return { blocked: false, reason: "" };

  const configured = (env["GUARD_OFFLOAD_HOSTS"] ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  if (configured.length === 0 || !configured.includes(shortHost(host)))
    return { blocked: false, reason: "" };

  const matched = findHeavyPattern(command);
  if (matched === undefined) return { blocked: false, reason: "" };

  return {
    blocked: true,
    reason: `Blocked local ${matched.label} on ${shortHost(host)}. Offload heavy compilation/benchmarks to a remote build host, or set ALLOW_LOCAL_COMPUTE=1 if the user explicitly authorized running locally.`,
  };
};

export const formatResponse = (evaluation: Evaluation, harness: Harness): string => {
  if (!evaluation.blocked) return "{}";

  if (harness === "agy") return JSON.stringify({ decision: "block", reason: evaluation.reason });

  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: evaluation.reason,
    },
  });
};

export type ParsedPayload =
  | { readonly ok: true; readonly payload: unknown }
  | { readonly ok: false; readonly reason: string };

export const parseJson = (raw: string): ParsedPayload => {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { ok: true, payload: {} };

  try {
    return { ok: true, payload: JSON.parse(trimmed) as unknown };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      reason: `Blocked: guard-local-compute could not parse hook stdin as JSON (${detail}). Provide valid PreToolUse hook JSON on stdin.`,
    };
  }
};

const main = async (): Promise<void> => {
  const { values } = parseArgs({
    options: {
      harness: { type: "string", short: "h", default: "claude" },
    },
    strict: false,
  });
  const harness: Harness = values.harness === "agy" ? "agy" : "claude";
  const raw = await streamText(process.stdin);
  const parsed = parseJson(raw);
  const evaluation: Evaluation = parsed.ok
    ? evaluateCommand(extractCommand(parsed.payload), process.env, hostname())
    : { blocked: true, reason: parsed.reason };
  process.stdout.write(`${formatResponse(evaluation, harness)}\n`);
  if (evaluation.blocked && harness === "agy") process.exitCode = 2;
};

const isMainModule = async (): Promise<boolean> => {
  const [, entry] = process.argv;
  if (entry === undefined) return false;

  try {
    return import.meta.url === pathToFileURL(await realpath(entry)).href;
  } catch {
    return false;
  }
};

if (await isMainModule()) await main();
