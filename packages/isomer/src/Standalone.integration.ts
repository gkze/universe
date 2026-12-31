/**
 * Run a copied engine with an empty search path. Compare embedded declarations
 * with Client and verify that the owner can reopen, cancel and materialize
 * work across processes without the original input directory.
 */
import * as Testing from "effected/bun/testing";
import { Effect, Schema } from "effect";
import { Files, invoke, materialize } from "#Goals";
import {
  applied,
  bytes,
  isolated,
  mac,
  receipt,
  transformer,
  wasmModule,
  workspace,
} from "#StandaloneFixture";
import { plan, realize } from "#Requests";
import { ChildProcess } from "effect/process";
import { Planned } from "#Schema";
import { evaluate } from "#Client";
import { expect } from "bun:test";

const decode = Schema.decodeEffect(Schema.fromJsonString(Planned), { onExcessProperty: "error" });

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
    expect(yield* fs.exists(`${root}/store/owner.db`)).toBe(true);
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

const nested = Files.tree({ source: Files.source("original") });
const tree = Files.tree({ nested, literal: Files.text("literal") });
const bundle = plan(materialize(tree, "out"), mac);

Testing.effect("unsupported Linux execution refuses admission before copying inputs", () =>
  Effect.gen(function* () {
    const { execute, fs, object, pending, sources } = yield* workspace;
    for (const execution of ["LinuxARM64", "LinuxX86_64"] as const) {
      const { proposal } = yield* evaluate(plan(materialize(tree, "out"), { ...mac, execution }));
      const failure = yield* Effect.flip(execute("submit", sources, proposal));
      expect(failure.stdout).toContain('"Unavailable"');
      expect(yield* pending).toEqual([]);
      expect(yield* fs.exists(object("hello"))).toBe(false);
    }
  }),
);

Testing.effect("each unqualified operation refuses admission before staging or enqueueing", () =>
  Effect.gen(function* () {
    const { execute, fs, object, pending, sources } = yield* workspace;
    const candidates = [
      Files.requiredTool("summarize"),
      Files.tree({ nested, directory: Files.workspace(".") }),
      invoke({
        tool: Files.wasm("original"),
        inputs: nested,
        arguments: [],
        result: "Directory",
        targets: [],
      }),
    ];
    for (const candidate of candidates) {
      const { proposal } = yield* evaluate(plan(candidate, mac));
      const failure = yield* Effect.flip(execute("submit", sources, proposal));
      expect(failure.stdout).toContain('"Unavailable"');
      expect(yield* pending).toEqual([]);
      expect(yield* fs.exists(object("hello"))).toBe(false);
    }
  }),
);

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
    expect(yield* resume(job.id)).toEqual({ ...result, reused: true });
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

Testing.effect("a stale cancellation cannot revoke a successor", () =>
  Effect.gen(function* () {
    const { submit, resume, execute, pending, proposal, job: first } = yield* admitted;
    const cancel = execute("cancel", JSON.stringify(first));
    yield* Effect.all([cancel, cancel]);
    expect((yield* Effect.flip(resume(first.id))).stdout).toContain('"Cancelled"');
    const second = yield* submit(proposal);
    expect(second.generation).toBeGreaterThan(first.generation);
    expect(second.nonce).not.toBe(first.nonce);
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

const transform = { Transform: { tool: "tool", source: "original", destination: "dist" } };

Testing.effect("embedded and client Wasm requests agree", () =>
  Effect.gen(function* () {
    const { fs, root: state, sources, execute } = yield* workspace;
    yield* fs.writeFile(`${sources}/tool`, transformer);
    const output = yield* receipt(yield* execute("transform", sources, transform));
    expect(yield* fs.readFileString(`${output.destination}/output`)).toBe("Aello");
    const goal = applied("original", "output");
    const request = realize(plan(materialize(goal, "dist"), mac), { state, sources });
    expect(yield* evaluate(request)).toEqual({ ...output, reused: true });
  }),
);

const outputs = Files.tree({
  first: applied("original", "one"),
  second: applied("original", "two"),
  third: applied("other", "three"),
});
const shared = plan(materialize(outputs, "dist"), mac);
Testing.effect("shared Wasm work preserves each output and input", () =>
  Effect.gen(function* () {
    const { fs, root: state, sources } = yield* workspace;
    yield* fs.writeFile(`${sources}/tool`, transformer);
    yield* fs.writeFileString(`${sources}/other`, "world");
    const request = evaluate(realize(shared, { state, sources }));
    const result = yield* request;
    expect(result.reused).toBe(false);
    const read = (name: string) => fs.readFileString(`${result.destination}/${name}`);
    const paths = ["first/one", "second/two", "third/three"];
    expect(yield* Effect.forEach(paths, read)).toEqual(["Aello", "Aello", "Aorld"]);
    expect(yield* request).toEqual({ ...result, reused: true });
  }),
);

Testing.effect("refuse guest imports and unbounded execution", () =>
  Effect.gen(function* () {
    const { fs, sources, execute, pending } = yield* workspace;
    const run = execute("transform", sources, transform);
    const imports = "020701016101620000";
    const spin = "0a0b01090003400c000b20000b";
    for (const binary of [wasmModule(imports), wasmModule("", spin)]) {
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
