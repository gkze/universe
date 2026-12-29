/**
 * Exercise the generated service and the real Blood library together. Cover
 * failure paths that Frame and its callers must handle at the ABI boundary.
 */
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path, Stream } from "effect";
import { Native, NativeLive } from "#Native";
import { decodeReply, encodeRequest } from "#Protocol";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { evaluate } from "#Client";
import { expect } from "bun:test";
import { frameLimit } from "#Frame";

const request = {
  goal: 0,
  rules: [{ Present: { slot: 0 } }],
  inputs: [{ input: { Content: { text: "雪 ☃" } }, tracked: true }],
} as const;

Testing.effect("fresh FFI preserves evidence, typed failures and the native frame limit", () =>
  Effect.gen(function* () {
    const fresh = yield* evaluate({ target: "rules", request });
    expect(fresh).toEqual({
      evaluation: {
        answer: true,
        records: [{ goal: 0, answer: true, evidence: { Read: { slot: 0, ...request.inputs[0] } } }],
        tracked: true,
      },
      reused: 0,
    });
    const cycle = yield* Effect.flip(
      evaluate({ target: "rules", request: { ...request, rules: [{ Negate: { child: 0 } }] } }),
    );
    expect(cycle).toMatchObject({ _tag: "EvaluationError", error: { Cycle: { goal: 0 } } });
    const text = "x".repeat(yield* frameLimit);
    const oversized = yield* Effect.flip(
      evaluate({
        target: "rules",
        request: { ...request, inputs: [{ input: { Content: { text } }, tracked: true }] },
      }),
    );
    expect(oversized).toMatchObject({ _tag: "EvaluationError", error: "Limit" });
    expect(yield* Effect.flip(evaluate({ target: "rules", request, root: "" }))).toMatchObject({
      error: "InvalidRequest",
    });
    const untracked = yield* evaluate({
      target: "rules",
      request: { ...request, inputs: [{ input: "Missing", tracked: false }] },
      root: "/absent",
    });
    expect(untracked.evaluation.tracked).toBe(false);
  }),
);

Testing.effect("short outputs refuse the call without changing caller memory", () =>
  Effect.gen(function* () {
    const api = yield* Native;
    const output = new Uint8Array((yield* api.isomer_frame_limit()) - 1).fill(1);
    const empty = new Uint8Array();
    const count = yield* api.isomer_call({
      route: new TextEncoder().encode(JSON.stringify("Fresh")),
      payload: empty,
      output,
    });
    expect(count).toBe(0);
    expect(output.every((byte) => byte === 1)).toBe(true);
  }).pipe(Effect.provide(NativeLive)),
);

Testing.effect("unknown routes and malformed headers cannot write a reply", () =>
  Effect.gen(function* () {
    const api = yield* Native;
    const output = new Uint8Array(yield* api.isomer_frame_limit()).fill(1);
    const payload = new Uint8Array();
    const invalidUtf8 = 255;
    for (const route of [
      new TextEncoder().encode('"Unknown"'),
      Uint8Array.of(invalidUtf8),
      new Uint8Array(output.length),
    ]) {
      expect(yield* api.isomer_call({ route, payload, output })).toBe(0);
      expect(output.every((byte) => byte === 1)).toBe(true);
    }
  }).pipe(Effect.provide(NativeLive)),
);

const runIsolated = (cwd: string) => (payload: Uint8Array) =>
  Run.text(
    ChildProcess.make(process.execPath, ["src/Bin.ts", "evaluate"], {
      cwd,
      env: { PATH: "" },
      extendEnv: false,
      stdin: Stream.make(payload),
    }),
  );

// Resolve dependencies from the real package while omitting all native tools
// and the coordinator. A new Bun process prevents a cached image masking loss.
const isolated = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const build = path.resolve(import.meta.dir, "../.build");
  const cwd = yield* fs.makeTempDirectoryScoped({ directory: build });
  yield* fs.copy(import.meta.dir, path.join(cwd, "src"));
  yield* fs.copyFile(path.join(import.meta.dir, "../package.json"), path.join(cwd, "package.json"));
  yield* fs.makeDirectory(path.join(cwd, ".build/current"), { recursive: true });
  const library = path.join(cwd, ".build/current/isomer.dylib");
  yield* fs.copyFile(path.join(build, "current/isomer.dylib"), library);
  return { run: runIsolated(cwd), library, fs, cwd, build };
});

Testing.effect("the CLI evaluates with only the library and fails without it", () =>
  Effect.gen(function* () {
    const { run, library, fs } = yield* isolated;
    const payload = new TextEncoder().encode(yield* encodeRequest(request));
    const reply = yield* decodeReply(yield* run(payload));
    expect(reply).toEqual({ Success: yield* evaluate({ target: "rules", request }) });
    const invalidUtf8 = 255;
    const invalid = yield* decodeReply(yield* run(Uint8Array.of(invalidUtf8)));
    expect(invalid).toEqual({ Failure: { error: "InvalidRequest" } });
    yield* fs.remove(library);
    const failure = yield* Effect.flip(run(payload));
    expect([failure.stdout, failure.stderr].join("\n")).toContain("load library");
  }),
);

const managed = Effect.gen(function* () {
  const { fs, run, cwd, build } = yield* isolated;
  const root = `${cwd}/.build`;
  yield* fs.rename(`${root}/current`, `${root}/a`);
  yield* fs.copyFile(`${build}/current/isomer.h`, `${root}/a/isomer.h`);
  yield* fs.symlink("a", `${root}/current`);
  const payload = new TextEncoder().encode(yield* encodeRequest(request));
  const rejected = Effect.gen(function* () {
    const failure = yield* Effect.flip(run(payload));
    expect([failure.stdout, failure.stderr].join("\n")).toContain("Incomplete Isomer generation");
  });
  const accepted = Effect.gen(function* () {
    expect(yield* decodeReply(yield* run(payload))).toMatchObject({ Success: { reused: 0 } });
  });
  return { accepted, rejected, fs, build, root, cwd };
});

Testing.effect("a managed reader refuses a torn generation until direct repair", () =>
  Effect.gen(function* () {
    const { accepted, rejected, fs, build, root, cwd } = yield* managed;
    yield* rejected;
    yield* fs.copyFile(`${build}/binding-seed`, `${root}/binding-seed`);
    yield* accepted;
    const schema = `${cwd}/src/Schema.ts`;
    yield* fs.writeFileString(schema, `${yield* fs.readFileString(schema)}\n`);
    yield* rejected;
    yield* fs.copyFile(`${import.meta.dir}/Schema.ts`, schema);
    yield* accepted;
  }),
);
