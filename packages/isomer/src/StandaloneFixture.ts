/**
 * Give standalone integration tests a private engine, state, and inputs.
 * Communicate with the copied executable only through the public protocol.
 */
import * as Testing from "effected/bun/testing";
import { Admission, Receipt } from "#Schema";
import { Effect, FileSystem, Schema, Stream } from "effect";
import { Files, action } from "#Goals";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";

export const mac = { execution: "MacOSARM64", target: "MacOSARM64" } as const;
// A one-page module exports memory and transform(i32) -> i32. It stores
// the byte 0x41 at address zero and returns the supplied byte count.
const header = "0061736d0100000001060160017f017f";
const memory = "030201000503010001071602066d656d6f72790200097472616e73666f726d0000";
const replace = "0a0e010c00410041c1003a000020000b";
export const wasmModule = (imports: string, code = replace): Uint8Array =>
  Uint8Array.fromHex(header + imports + memory + code);
export const transformer = wasmModule("");
export const applied = (input: string, output: string): ReturnType<typeof action> =>
  action({
    executable: Files.wasm("tool"),
    inputs: Files.tree({ input: Files.source(input) }),
    arguments: ["input"],
    output,
  });

export const bytes = new TextEncoder();
export const isolated = Effect.gen(function* () {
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

const ticket = Schema.decodeEffect(Schema.fromJsonString(Admission));
export const receipt = Schema.decodeEffect(Schema.fromJsonString(Receipt));
const queue = Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Admission)));
export const workspace = Effect.gen(function* () {
  const env = yield* isolated;
  const sources = `${env.cwd}/inputs`;
  yield* Testing.writeFile(`${sources}/original`, "hello");
  const execute = (mode: string, arg: string, input?: unknown) =>
    env.command([mode, env.root, arg], bytes.encode(JSON.stringify(input)));
  const pending = env.command(["pending", env.root]).pipe(Effect.flatMap(queue));
  const rekey = env.command(["rekey", env.root]).pipe(Effect.flatMap(queue));
  const submit = (goal: unknown) => execute("submit", sources, goal).pipe(Effect.flatMap(ticket));
  const resume = (id: string) =>
    execute("resume", id).pipe(Effect.flatMap(receipt), Effect.catchTag("SchemaError", Effect.die));
  return { ...env, sources, execute, pending, rekey, submit, resume };
});
