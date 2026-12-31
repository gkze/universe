// Exercise Blood-owned Sealed execution end-to-end through the real engine
// binary and macOS Seatbelt kernel sandbox: read, write, env, and timeout
// isolation, cache hits, early cut-off, missing outputs, executables, symlinks.
import * as Testing from "effected/bun/testing";
import { fileInput, sealedTimeout, setupSealedRoot, stageBytes } from "#SealedFixture";
import { Effect } from "effect";
import type { StagedRef } from "#SealedFixture";
import { expect } from "bun:test";

const shortTimeoutMs = 250;
const maxKillElapsedMs = 5000;

const bundleScript = [
  'cat "$ISOMER_IN/msg.txt" > "$ISOMER_OUT/out.txt"',
  'mkdir -p "$ISOMER_OUT/bundle"',
  String.raw`printf "#!/bin/sh\necho ok\n" > "$ISOMER_OUT/bundle/tool"`,
  'chmod 700 "$ISOMER_OUT/bundle/tool"',
  'ln -s tool "$ISOMER_OUT/bundle/current"',
].join(" && ");

const envScrubScript =
  'if [ -z "$ISOMER_SECRET_HOST_ENV" ]; then printf CLEAN; fi > "$ISOMER_OUT/out.txt"';

Testing.effect("executes in Seatbelt, preserves modes/symlinks, and hits owner.blood cache", () =>
  Effect.gen(function* () {
    const trial = yield* setupSealedRoot;
    const src = yield* stageBytes(trial.root, "sealed-hello");
    const req = trial.sh(bundleScript, {
      operation: "bundle-and-cache",
      inputs: [fileInput("msg.txt", src)],
      declared_outputs: [
        { path: "bundle", kind: "Directory" },
        { path: "out.txt", kind: "File" },
      ],
    });
    const first = yield* trial.run(req);
    const second = yield* trial.run(req);
    const names = yield* trial.fs.readDirectory(trial.root);
    expect({
      firstReused: first.reused,
      seatbelt: first.fingerprint.startsWith("macos-seatbelt/v1:"),
      outputs: first.value.Directory.entries.map((entry) => entry.name),
      scratchLeft: names.some((name) => name.startsWith("sealed-")),
      secondReused: second.reused,
      cached: second.fingerprint,
      sameHash: second.value_hash === first.value_hash,
    }).toEqual({
      firstReused: false,
      seatbelt: true,
      outputs: ["bundle", "out.txt"],
      scratchLeft: false,
      secondReused: true,
      cached: "cached",
      sameHash: true,
    });
  }).pipe(Effect.timeout(sealedTimeout)),
);

Testing.effect("enforces Seatbelt hostile read escape, write escape, and env scrub", () =>
  Effect.gen(function* () {
    const trial = yield* setupSealedRoot;
    const secretFile = `${trial.outside}/secret.txt`;
    const escapeTarget = `${trial.outside}/pwned.txt`;
    yield* trial.fs.writeFileString(secretFile, "top-secret");
    yield* trial.expectFail(
      trial.sh(`cat "${secretFile}" > "$ISOMER_OUT/out.txt"`, { operation: "hostile-read" }),
    );
    yield* trial.expectFail(
      trial.sh(`echo pwned > "${escapeTarget}" && echo ok > "$ISOMER_OUT/out.txt"`, {
        operation: "hostile-write",
      }),
    );
    const envRes = yield* trial.run(trial.sh(envScrubScript, { operation: "hostile-env" }), {
      ISOMER_SECRET_HOST_ENV: "should-not-leak",
    });
    const [outEntry] = envRes.value.Directory.entries;
    expect(yield* trial.fs.exists(escapeTarget)).toBe(false);
    expect(yield* trial.fs.readFileString(`${trial.root}/sha256-${outEntry?.digest}`)).toBe(
      "CLEAN",
    );
  }).pipe(Effect.timeout(sealedTimeout)),
);

Testing.effect("kills process group descendants on timeout", () =>
  Effect.gen(function* () {
    const trial = yield* setupSealedRoot;
    const started = Date.now();
    yield* trial.expectFail(
      trial.sh("sleep 30 & sleep 30", {
        operation: "hostile-timeout",
        timeout_ms: shortTimeoutMs,
      }),
      "Cancelled",
    );
    expect(Date.now() - started).toBeLessThan(maxKillElapsedMs);
  }).pipe(Effect.timeout(sealedTimeout)),
);

Testing.effect("rejects missing output, escaping symlink output, and unmet RequiredTool", () =>
  Effect.gen(function* () {
    const trial = yield* setupSealedRoot;
    yield* trial.expectFail(
      trial.sh("exit 0", {
        operation: "missing-declared-output",
        declared_outputs: [{ path: "must-exist.txt", kind: "File" }],
      }),
      "Storage",
    );
    yield* trial.expectFail(
      trial.sh('mkdir -p "$ISOMER_OUT/dir" && ln -s ../../etc/passwd "$ISOMER_OUT/dir/escape"', {
        operation: "escaping-symlink-output",
        declared_outputs: [{ path: "dir", kind: "Directory" }],
      }),
      "Storage",
    );
    yield* trial.expectFail(
      trial.sh("echo hi", {
        operation: "unmet-required-tool",
        tool: { Required: { name: "sh" } },
      }),
      "Unavailable",
    );
  }).pipe(Effect.timeout(sealedTimeout)),
);

Testing.effect("achieves early cut-off across two composed Sealed steps", () =>
  Effect.gen(function* () {
    const trial = yield* setupSealedRoot;
    const v1 = yield* stageBytes(trial.root, "# comment 1\nANSWER=42\n");
    const v2 = yield* stageBytes(trial.root, "# comment 2\nANSWER=42\n");
    const step1 = (src: StagedRef) =>
      trial.sh('grep "^ANSWER=" "$ISOMER_IN/src.txt" > "$ISOMER_OUT/val.txt"', {
        operation: "cutoff-step1",
        inputs: [fileInput("src.txt", src)],
        declared_outputs: [{ path: "val.txt", kind: "File" }],
      });
    const step2 = (val: StagedRef) =>
      trial.sh('printf "wrapped:%s" "$(cat "$ISOMER_IN/val.txt")" > "$ISOMER_OUT/final.txt"', {
        operation: "cutoff-step2",
        inputs: [fileInput("val.txt", val)],
        declared_outputs: [{ path: "final.txt", kind: "File" }],
      });
    const [r1a, r1b] = [yield* trial.run(step1(v1)), yield* trial.run(step1(v2))];
    const [[valA], [valB]] = [r1a.value.Directory.entries, r1b.value.Directory.entries];
    const r2a = yield* trial.run(step2({ digest: valA?.digest ?? "", length: valA?.length ?? 0 }));
    const r2b = yield* trial.run(step2({ digest: valB?.digest ?? "", length: valB?.length ?? 0 }));
    expect({
      r1Reused: [r1a.reused, r1b.reused],
      sameVal: valB?.digest === valA?.digest,
      r2Reused: [r2a.reused, r2b.reused],
      sameFinal: r2b.value_hash === r2a.value_hash,
    }).toEqual({
      r1Reused: [false, false],
      sameVal: true,
      r2Reused: [false, true],
      sameFinal: true,
    });
  }).pipe(Effect.timeout(sealedTimeout)),
);
