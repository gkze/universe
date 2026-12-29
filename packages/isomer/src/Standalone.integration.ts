/**
 * Run a copied engine with an empty search path. Compare embedded declarations
 * with Client and verify that the owner can reopen, cancel and materialize
 * work across processes without the original input directory.
 */
import * as Testing from "effected/bun/testing";
import { Admission, Planned, Receipt } from "#Schema";
import { Effect, FileSystem, Schema, Stream } from "effect";
import { Files, action, materialize, plan, realize } from "#Goals";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { evaluate } from "#Client";
import { expect } from "bun:test";

const decode = Schema.decodeEffect(Schema.fromJsonString(Planned), { onExcessProperty: "error" });
const bytes = new TextEncoder();
const mac = { execution: "MacOSArm64", target: "MacOSArm64" } as const;

const isolated = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const cwd = yield* Testing.temporaryDirectory;
  const root = `${cwd}/state`;
  const engine = `${cwd}/isomer`;
  yield* fs.copyFile(`${import.meta.dir}/../.build/current/engine`, engine);
  yield* fs.makeDirectory(root, { mode: 0o700 });
  const command = (args: readonly string[], input: Uint8Array = new Uint8Array()) =>
    Run.text(
      ChildProcess.make(engine, args, {
        cwd,
        env: { PATH: "" },
        extendEnv: false,
        stdin: Stream.make(input),
      }),
    );
  const run = (input: Uint8Array) => command(["text", root], input);
  const object = (text: string) => `${root}/sha256-${Bun.SHA256.hash(text, "hex")}`;
  return { fs, root, run, object, cwd, engine, command };
});

Testing.effect("a worker probe outside the sandbox must fail", () =>
  Effect.gen(function* () {
    const { command } = yield* isolated;
    expect(yield* Effect.flip(command(["wasm-probe"]))).toBeDefined();
  }),
);

Testing.effect("the executable agrees with the client and reopens its file and trace", () =>
  Effect.gen(function* () {
    const { fs, run, object, root } = yield* isolated;
    for (const text of ["", 'λ😀\n\u0000quoted "text"']) {
      const request = run(bytes.encode(text));
      const trace = yield* request;
      const reference = yield* evaluate(plan(Files.text(text), mac));
      expect(yield* decode(trace)).toEqual({ Success: reference });
      expect(yield* fs.readFile(object(text))).toEqual(bytes.encode(text));
      expect(yield* fs.readFileString(object(trace))).toBe(trace);
      expect(yield* request).toBe(trace);
    }
    expect(yield* fs.exists(`${root}/isomer.db`)).toBe(true);
  }),
);

Testing.effect("a corrupt file or trace refuses a hit and preserves the damaged bytes", () =>
  Effect.gen(function* () {
    const { fs, run, object } = yield* isolated;
    for (const text of ["file", "trace"]) {
      const request = run(bytes.encode(text));
      const trace = yield* request;
      const path = object(text === "file" ? text : trace);
      const damaged = yield* fs.readFile(path);
      damaged.fill(0);
      yield* fs.writeFile(path, damaged);
      expect((yield* Effect.flip(request)).stdout).toContain('"Storage"');
      expect(yield* fs.readFile(path)).toEqual(damaged);
    }
  }),
);

Testing.effect("invalid and oversized input cannot create state", () =>
  Effect.gen(function* () {
    const { fs, run, root } = yield* isolated;
    const invalid = 255;
    const oversized = 65_536;
    const malformed = yield* Effect.flip(run(Uint8Array.of(invalid)));
    expect(malformed.stdout).toContain('"InvalidRequest"');
    const long = yield* Effect.flip(run(new Uint8Array(oversized)));
    expect(long.stdout).toContain('"Limit"');
    expect(yield* fs.readDirectory(root)).toEqual([]);
  }),
);

Testing.effect("cancelling before the end of input cannot publish a partial value", () =>
  Effect.gen(function* () {
    const { fs, root, engine, cwd } = yield* isolated;
    const child = yield* ChildProcess.make(engine, ["text", root], {
      cwd,
      env: { PATH: "" },
      extendEnv: false,
      stdin: "pipe",
    });
    yield* child.kill({ killSignal: "SIGKILL" });
    expect(yield* child.exitStatus).toEqual({ _tag: "Signaled", signal: "SIGKILL" });
    expect(yield* fs.readDirectory(root)).toEqual([]);
  }),
);

const ticket = Schema.decodeEffect(Schema.fromJsonString(Admission));
const receipt = Schema.decodeEffect(Schema.fromJsonString(Receipt));
const queue = Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Admission)));
const workspace = Effect.gen(function* () {
  const env = yield* isolated;
  const sources = `${env.cwd}/inputs`;
  yield* env.fs.makeDirectory(sources);
  yield* env.fs.writeFileString(`${sources}/original`, "hello");
  const execute = (mode: string, arg: string, input?: unknown) =>
    env.command([mode, env.root, arg], bytes.encode(JSON.stringify(input)));
  const pending = env.command(["pending", env.root]).pipe(Effect.flatMap(queue));
  const submit = (proposal: unknown) =>
    execute("submit", sources, proposal).pipe(Effect.flatMap(ticket));
  const resume = (id: string) =>
    execute("resume", id).pipe(Effect.flatMap(receipt), Effect.catchTag("SchemaError", Effect.die));
  return { ...env, sources, execute, pending, submit, resume };
});

const literal = Files.text("literal");
const tree = Files.tree({ nested: Files.tree({ source: Files.source("original") }), literal });
const bundle = plan(materialize(tree, "out"), mac);

const admitted = Effect.gen(function* () {
  const env = yield* workspace;
  const { proposal } = yield* evaluate(bundle);
  const job = yield* env.submit(proposal);
  expect(yield* env.submit(proposal)).toEqual(job);
  expect(yield* env.pending).toEqual([job]);
  return { ...env, proposal, job };
});

Testing.effect("admission pins the input closure and resumes after the source disappears", () =>
  Effect.gen(function* () {
    const { fs, sources, resume, pending, job } = yield* admitted;
    yield* fs.remove(sources, { recursive: true });
    const result = yield* resume(job.id);
    expect(result.reused).toBe(false);
    expect(yield* pending).toEqual([]);
    expect(yield* fs.readFileString(`${result.destination}/nested/source`)).toBe("hello");
    const repeat = yield* resume(job.id);
    expect(repeat).toEqual({ ...result, reused: true });
  }),
);

Testing.effect("a cached tree verifies the content of each leaf", () =>
  Effect.gen(function* () {
    const { fs, resume, job, object } = yield* admitted;
    yield* resume(job.id);
    yield* fs.writeFileString(object("literal"), "damaged");
    expect((yield* Effect.flip(resume(job.id))).stdout).toContain('"Storage"');
  }),
);

Testing.effect(
  "cancellation fences the admission and stale retries cannot cancel its successor",
  () =>
    Effect.gen(function* () {
      const { submit, resume, execute, pending, proposal, job: first } = yield* admitted;
      const cancel = execute("cancel", JSON.stringify(first));
      yield* Effect.all([cancel, cancel]);
      expect((yield* Effect.flip(resume(first.id))).stdout).toContain('"Cancelled"');
      const second = yield* submit(proposal);
      expect(second.generation).toBeGreaterThan(first.generation);
      expect((yield* Effect.flip(cancel)).stdout).toContain('"InvalidRequest"');
      expect(yield* pending).toEqual([second]);
      expect((yield* resume(second.id)).reused).toBe(false);
    }),
);

const conflicted = Effect.gen(function* () {
  const env = yield* admitted;
  const { fs, root, job, resume, pending } = env;
  const path = `${root}/result-${job.id}`;
  yield* fs.writeFileString(path, "mine");
  expect((yield* Effect.flip(resume(job.id))).stdout).toContain('"Storage"');
  expect(yield* pending).toEqual([job]);
  expect(yield* fs.readFileString(path)).toBe("mine");
  yield* fs.remove(path);
  return env;
});

Testing.effect("reconciliation stays pending on conflict and clears abandoned staging", () =>
  Effect.gen(function* () {
    const { fs, root, resume, pending, job } = yield* conflicted;
    const stage = `${root}/stage-${job.id}`;
    yield* fs.makeDirectory(stage);
    yield* fs.writeFileString(`${stage}/partial`, "abandoned");
    const result = yield* resume(job.id);
    expect(yield* fs.exists(stage)).toBe(false);
    expect(result.reused).toBe(true);
    expect(yield* pending).toEqual([]);
  }),
);
Testing.effect("a replay never overwrites a changed destination", () =>
  Effect.gen(function* () {
    const { fs, resume, job, pending } = yield* admitted;
    const result = yield* resume(job.id);
    const dest = `${result.destination}/literal`;
    yield* fs.writeFileString(dest, "edited");
    expect((yield* Effect.flip(resume(job.id))).stdout).toContain('"Storage"');
    expect(yield* fs.readFileString(dest)).toBe("edited");
    expect(yield* pending).toEqual([job]);
    yield* fs.writeFileString(dest, "literal");
    expect((yield* resume(job.id)).reused).toBe(true);
    expect(yield* pending).toEqual([]);
  }),
);

Testing.effect(
  "concurrent public goals share one execution and track source changes conservatively",
  () =>
    Effect.gen(function* () {
      const { fs, root: state, sources } = yield* workspace;
      const request = evaluate(realize(bundle, { state, sources }));
      const results = yield* Effect.all([request, request], { concurrency: "unbounded" });
      const [first, second] = results;
      expect(second).toEqual({ ...first, reused: !first.reused });
      yield* fs.writeFileString(`${sources}/original`, "changed");
      expect((yield* request).id).not.toBe(first.id);
      yield* fs.remove(`${sources}/original`);
      yield* fs.symlink(`${state}/isomer.db`, `${sources}/original`);
      expect(yield* Effect.flip(request)).toMatchObject({ error: "InvalidRequest" });
    }),
);

// A one-page module exports memory and transform(i32) -> i32. It stores
// the byte 0x41 at address zero and returns the supplied byte count.
const header = "0061736d0100000001060160017f017f";
const memory = "030201000503010001071602066d656d6f72790200097472616e73666f726d0000";
const replace = "0a0e010c00410041c1003a000020000b";
const transformer = Uint8Array.fromHex(header + memory + replace);
const transform = { Transform: { tool: "tool", source: "original", destination: "dist" } };

Testing.effect(
  "the embedded Effect declaration and public goal agree on an isolated Wasm action",
  () =>
    Effect.gen(function* () {
      const { fs, root: state, sources, execute } = yield* workspace;
      yield* fs.writeFile(`${sources}/tool`, transformer);
      const output = yield* receipt(yield* execute("transform", sources, transform));
      expect(yield* fs.readFileString(`${output.destination}/output`)).toBe("Aello");
      const goal = action({
        executable: Files.wasm("tool"),
        inputs: Files.tree({ input: Files.source("original") }),
        arguments: ["input"],
        output: "output",
      });
      const request = realize(plan(materialize(goal, "dist"), mac), { state, sources });
      expect(yield* evaluate(request)).toEqual({ ...output, reused: true });
    }),
);

Testing.effect("refuse guest imports and unbounded execution", () =>
  Effect.gen(function* () {
    const { fs, sources, execute, pending } = yield* workspace;
    const run = execute("transform", sources, transform);
    const imports = "020701016101620000";
    const spin = "0a0b01090003400c000b20000b";
    for (const code of [header + imports + memory + replace, header + memory + spin]) {
      const binary = Uint8Array.fromHex(code);
      expect(WebAssembly.validate(binary)).toBe(true);
      yield* fs.writeFile(`${sources}/tool`, binary);
      expect((yield* Effect.flip(run)).stdout).toContain('"InvalidRequest"');
    }
    expect(yield* pending).toEqual([]);
  }),
);

Testing.effect("refuse invalid modules and oversized input", () =>
  Effect.gen(function* () {
    const { fs, sources, execute, pending } = yield* workspace;
    const run = execute("transform", sources, transform);
    yield* fs.writeFileString(`${sources}/tool`, "native");
    expect((yield* Effect.flip(run)).stdout).toContain('"InvalidRequest"');
    yield* fs.writeFile(`${sources}/tool`, transformer);
    const tooLarge = 65_537;
    yield* fs.writeFile(`${sources}/original`, new Uint8Array(tooLarge));
    expect((yield* Effect.flip(run)).stdout).toContain('"Limit"');
    expect(yield* pending).toEqual([]);
  }),
);
