/**
 * Unit and CLI integration tests for `guard-local-compute`.
 */
import { describe, test } from "node:test";
import { evaluateCommand, extractCommand, formatResponse, parseJson } from "#guard-local-compute";
import { hostname, tmpdir } from "node:os";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import type { Harness } from "#guard-local-compute";
import assert from "node:assert/strict";
import { once } from "node:events";
import path from "node:path";
import process from "node:process";
import { spawn } from "node:child_process";
import { text as streamText } from "node:stream/consumers";

const scriptPath = path.join(import.meta.dirname, "guard-local-compute.ts");

const withTempDir = async <Out>(fn: (dir: string) => Promise<Out>): Promise<Out> => {
  const dir = await mkdtemp(path.join(tmpdir(), "guard-local-compute-test-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
};

type CliOptions = {
  readonly args?: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly input: string;
};

type CliResult = {
  readonly exitCode: number | null;
  readonly stderr: string;
  readonly stdout: string;
};

const runCli = async (executablePath: string, options: CliOptions): Promise<CliResult> => {
  const child = spawn(process.execPath, [executablePath, ...(options.args ?? [])], {
    env: { ...process.env, ...options.env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stdin.end(options.input);
  const [stdout, stderr] = await Promise.all([
    streamText(child.stdout),
    streamText(child.stderr),
    once(child, "close"),
  ]);
  return { exitCode: child.exitCode, stderr, stdout };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const parseObject = (raw: string): Record<string, unknown> => {
  const parsed: unknown = JSON.parse(raw);
  assert.ok(isRecord(parsed), "expected JSON object output");
  return parsed;
};

const currentShortHost = (): string => (hostname().split(".")[0] ?? hostname()).toLowerCase();

void describe("guard-local-compute", () => {
  const env = { GUARD_OFFLOAD_HOSTS: "laptop-a, laptop-b" };

  void test("blocks heavy local builds and benchmarks on configured hosts", () => {
    for (const cmd of [
      "cargo build --release",
      "cargo +nightly test --profile=release",
      "cargo bench --workspace",
      "swift build -c release",
      "xcodebuild -scheme Demo",
    ]) {
      const result = evaluateCommand(cmd, env, "laptop-a.local");
      assert.equal(result.blocked, true);
      assert.ok(result.reason.includes("ALLOW_LOCAL_COMPUTE=1"));
    }
  });

  void test("allows lightweight commands, remote ssh/rex commands, other hosts, and explicit opt-in", () => {
    assert.equal(evaluateCommand("cargo test", env, "laptop-a").blocked, false);
    assert.equal(
      evaluateCommand("ssh buildbox 'cargo build --release'", env, "laptop-a").blocked,
      false,
    );
    assert.equal(evaluateCommand("rex exec cargo build --release", env, "laptop-a").blocked, false);
    assert.equal(evaluateCommand("cargo build --release", env, "buildbox").blocked, false);
    assert.equal(evaluateCommand("cargo build --release", {}, "laptop-a").blocked, false);
    assert.equal(
      evaluateCommand("ALLOW_LOCAL_COMPUTE=1 cargo build --release", env, "laptop-a").blocked,
      false,
    );
    assert.equal(
      evaluateCommand("cargo build --release", { ...env, ALLOW_LOCAL_COMPUTE: "1" }, "laptop-a")
        .blocked,
      false,
    );
  });

  void test("remote prefixes do not whitelist later compound commands", () => {
    assert.equal(evaluateCommand("rex status && cargo bench", env, "laptop-a").blocked, true);
    assert.equal(
      evaluateCommand("ssh argus true; cargo build --release", env, "laptop-a").blocked,
      true,
    );
    assert.equal(
      evaluateCommand("ssh argus 'true' || xcodebuild -scheme Demo", env, "laptop-a").blocked,
      true,
    );
    assert.equal(
      evaluateCommand("tailscale ssh buildbox cargo test && cargo bench", env, "laptop-a").blocked,
      true,
    );
  });

  void test("blocks heavy commands behind env prefixes, wrappers, newlines, and subshells", () => {
    const blockedCases = [
      "CARGO_BUILD_JOBS=2 cargo bench",
      "RUSTFLAGS=-Ctarget-cpu=native cargo build --release",
      "env CARGO_BUILD_JOBS=2 cargo bench",
      "time cargo bench",
      "nice -n 10 cargo bench",
      "cargo test\ncargo bench",
      "echo ready\nxcodebuild -scheme Demo",
      "(cargo bench)",
      "cd sub && (CARGO_BUILD_JOBS=2 cargo bench)",
      "echo $(cargo build --release)",
    ];
    for (const cmd of blockedCases)
      assert.equal(evaluateCommand(cmd, env, "laptop-a").blocked, true, cmd);
  });

  void test("extracts commands from Claude Code and Antigravity hook payloads", () => {
    assert.equal(extractCommand({ tool_input: { command: "cargo bench" } }), "cargo bench");
    assert.equal(extractCommand({ tool_input: { CommandLine: "xcodebuild" } }), "xcodebuild");
    assert.equal(extractCommand(JSON.parse("null")), "");
  });

  void test("formats harness-specific deny responses", () => {
    const blocked = { blocked: true, reason: "offload it" };
    assert.deepEqual(JSON.parse(formatResponse(blocked, "claude")), {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: "offload it",
      },
    });
    assert.deepEqual(JSON.parse(formatResponse(blocked, "agy")), {
      decision: "block",
      reason: "offload it",
    });
    assert.equal(formatResponse({ blocked: false, reason: "" }, "claude"), "{}");
  });

  void test("parseJson treats empty stdin as empty payload and fails closed on malformed JSON", () => {
    assert.deepEqual(parseJson("   "), { ok: true, payload: {} });
    assert.equal(parseJson('{"tool_input":{"command":"cargo bench"}}').ok, true);
    const malformed = parseJson("{not json");
    assert.equal(malformed.ok, false);
    if (!malformed.ok) assert.ok(malformed.reason.includes("could not parse hook stdin as JSON"));
  });

  void test("runs main() when invoked through a symlink", () =>
    withTempDir(async (root) => {
      const link = path.join(root, "guard-local-compute");
      await symlink(scriptPath, link);
      const result = await runCli(link, {
        env: { GUARD_OFFLOAD_HOSTS: currentShortHost() },
        input: JSON.stringify({ tool_input: { command: "cargo bench" } }),
      });
      assert.equal(result.stderr, "");
      assert.equal(result.exitCode, 0);
      const response = parseObject(result.stdout);
      const hookOutput = response["hookSpecificOutput"];
      assert.ok(isRecord(hookOutput), "expected hookSpecificOutput");
      assert.equal(hookOutput["permissionDecision"], "deny");
      const reason = hookOutput["permissionDecisionReason"];
      assert.ok(typeof reason === "string" && reason.includes("ALLOW_LOCAL_COMPUTE=1"));
    }));

  void test("honors ALLOW_LOCAL_COMPUTE=1 when invoked as a hook", () =>
    withTempDir(async (root) => {
      const link = path.join(root, "guard-local-compute");
      await symlink(scriptPath, link);
      const result = await runCli(link, {
        args: ["--harness", "agy"],
        env: { ALLOW_LOCAL_COMPUTE: "1", GUARD_OFFLOAD_HOSTS: currentShortHost() },
        input: JSON.stringify({ tool_input: { command: "cargo bench" } }),
      });
      assert.equal(result.stderr, "");
      assert.equal(result.exitCode, 0);
      assert.equal(result.stdout.trim(), "{}");
    }));

  void test("fails closed when hook stdin is malformed JSON", () =>
    withTempDir(async (root) => {
      const link = path.join(root, "guard-local-compute");
      await symlink(scriptPath, link);
      const result = await runCli(link, {
        args: ["--harness", "agy"],
        env: {},
        input: "{not json",
      });
      assert.equal(result.stderr, "");
      assert.equal(result.exitCode, 2);
      const response = parseObject(result.stdout);
      assert.equal(response["decision"], "block");
      const { reason } = response;
      assert.ok(
        typeof reason === "string" && reason.includes("could not parse hook stdin as JSON"),
      );
    }));

  void test("denies heavy commands through the hook CLI", () =>
    withTempDir(async (root) => {
      const link = path.join(root, "guard-local-compute");
      await symlink(scriptPath, link);
      const harnesses: readonly Harness[] = ["claude", "agy"];
      const runs = await Promise.all(
        harnesses.map(async (harness) => ({
          harness,
          result: await runCli(link, {
            args: ["--harness", harness],
            env: { GUARD_OFFLOAD_HOSTS: currentShortHost() },
            input: JSON.stringify({
              tool_input: { command: "rex status && CARGO_BUILD_JOBS=2 cargo bench" },
            }),
          }),
        })),
      );
      for (const { harness, result } of runs) {
        assert.equal(result.stderr, "");
        assert.equal(result.exitCode, harness === "agy" ? 2 : 0);
        const response = parseObject(result.stdout);
        if (harness === "agy") assert.equal(response["decision"], "block");
        else {
          const hookOutput = response["hookSpecificOutput"];
          assert.ok(isRecord(hookOutput), "expected hookSpecificOutput");
          assert.equal(hookOutput["permissionDecision"], "deny");
        }
      }
    }));
});
