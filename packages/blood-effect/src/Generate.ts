/**
 * Source generation runs only at build time. The emitted module opens its
 * shared library lazily when the consumer provides the generated layer.
 */
import { Data, Effect, FileSystem, Path, Stream } from "effect";
import { AtomicFile } from "effected/files/AtomicFile";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";

export class InvalidExport extends Data.TaggedError("InvalidExport")<{
  readonly message: string;
}> {}

// The pinned Swift toolchain ships Clang. Freestanding mode only requires
// its built-in headers for the integer types and size_t in the Blood ABI.
const inspect = Effect.fn("bloodEffect.inspect")(function* (header: string) {
  const path = yield* Path.Path;
  const swift = yield* Run.text(
    ChildProcess.make("mise", ["where", "swift"], { extendEnv: true, stdin: "ignore" }),
  );
  const clang = path.join(swift.trim(), "usr", "bin", "clang");
  const args = [
    "-x",
    "c",
    "-ffreestanding",
    "-Werror",
    "-fsyntax-only",
    "-Xclang",
    "-ast-dump=json",
    header,
  ];
  return yield* Run.text(ChildProcess.make(clang, args, { stdin: "ignore" }), { trim: false });
});

const utf8 = new TextEncoder();

type Module = { readonly output: string } & (
  | { readonly header: string; readonly library: string }
  | { readonly declarations: string }
);

export type Emission = {
  readonly command: readonly ["service", string, string] | readonly ["schema"];
  readonly input: string;
};

export const runEmitter = Effect.fn("bloodEffect.runEmitter")(function* (
  command: Emission["command"] | readonly ["observe"],
  input: string,
  program?: string,
) {
  const [kind] = command;
  const args =
    program === undefined
      ? ["run", "--quiet", "--locked", "-p", "blood-effect", "--", ...command]
      : command;
  const stdin = Stream.make(utf8.encode(input));
  return yield* Run.text(
    ChildProcess.make(program ?? "cargo", args, {
      cwd: import.meta.dir,
      extendEnv: true,
      stdin,
    }),
    { trim: false },
  ).pipe(
    Effect.mapError(
      (cause) => new InvalidExport({ message: `Cannot emit Blood ${kind}. ${String(cause)}` }),
    ),
  );
});

const service = Effect.fn("bloodEffect.service")(function* (
  options: Extract<Module, { header: string }>,
) {
  const path = yield* Path.Path;
  const name = path.basename(options.output, ".ts");
  const library = path.relative(
    path.dirname(path.resolve(options.output)),
    path.resolve(options.library),
  );
  const declarations = yield* inspect(path.resolve(options.header));
  const url = library
    .split(path.sep)
    .map((part) => encodeURIComponent(part))
    .join("/");
  return { command: ["service", name, url], input: declarations } as const;
});

// Loading the command catalog must work before setup builds the native addon.
const checker = Effect.tryPromise({
  // oxlint-disable-next-line typescript/promise-function-async -- Effect owns the module load.
  try: () => import("#TypeScript"),
  catch: (cause) =>
    new InvalidExport({ message: `Cannot load TypeScript checks. ${String(cause)}` }),
}).pipe(Effect.flatMap(({ makeChecker }) => makeChecker));

type Emit = (
  requests: readonly Emission[],
) => Effect.Effect<
  readonly { readonly source: string; readonly reused: boolean }[],
  InvalidExport,
  Effect.Services<ReturnType<typeof runEmitter>>
>;

export const direct =
  (program?: string): Emit =>
  (requests) =>
    Effect.forEach(requests, ({ command, input }) =>
      runEmitter(command, input, program).pipe(Effect.map((source) => ({ source, reused: false }))),
    );

const describe = Effect.fn("bloodEffect.describe")(function* (target: Module) {
  const path = yield* Path.Path;
  const output = path.resolve(target.output);
  if (path.extname(output) !== ".ts") {
    return yield* new InvalidExport({ message: "Expected a .ts destination" });
  }
  // Atomic replacement addresses a directory entry. Compare the physical
  // parents and conservatively reject case aliases on Darwin.
  const directory = yield* (yield* FileSystem.FileSystem).realPath(path.dirname(output));
  const name = path.basename(output);
  const destination = path.join(
    directory,
    process.platform === "darwin" ? name.normalize("NFD").toLowerCase() : name,
  );
  const request: Emission =
    "declarations" in target
      ? { command: ["schema"], input: target.declarations }
      : yield* service(target);
  return { output, request, destination };
});

const prepare = Effect.fn("bloodEffect.prepare")(function* (
  modules: readonly Module[],
  emit: Emit,
) {
  const validate = yield* checker;
  const targets = yield* Effect.forEach(modules, describe);
  if (new Set(targets.map((item) => item.destination)).size !== targets.length) {
    return yield* new InvalidExport({ message: "Duplicate Blood output" });
  }
  const results = yield* emit(targets.map((item) => item.request));
  if (results.length !== targets.length) {
    return yield* new InvalidExport({ message: "Unexpected Blood emission count" });
  }
  return yield* Effect.forEach(targets, ({ output, request }, index) =>
    Effect.gen(function* () {
      const result = results[index];
      if (result === undefined) {
        return yield* new InvalidExport({ message: "Missing Blood emission" });
      }
      const code = yield* validate(output, result.source);
      return { output, code, kind: request.command[0], reused: result.reused };
    }),
  );
});

type Options = {
  readonly modules: readonly [Module, ...Module[]];
  readonly check: boolean;
  readonly emit?: Emit;
};

const preflight = Effect.fn("bloodEffect.preflight")(function* (
  { output, code, kind }: Effect.Success<ReturnType<typeof prepare>>[number],
  check: boolean,
) {
  const fs = yield* FileSystem.FileSystem;
  const matches = yield* fs.readFile(output).pipe(
    Effect.map((bytes) => Buffer.compare(bytes, utf8.encode(code)) === 0),
    Effect.catchIf(
      (error) => error.reason._tag === "NotFound",
      () => Effect.succeed(false),
    ),
  );
  if (matches) {
    return false;
  }
  if (check) {
    return yield* new InvalidExport({
      message: `Stale Blood ${kind} ${output}. Regenerate the bindings.`,
    });
  }
  return true;
});

export const generate = Effect.fn("bloodEffect.generate")(function* ({
  modules,
  check,
  emit = direct(),
}: Options) {
  const prepared = yield* prepare(modules, emit);
  const writes = yield* Effect.forEach(prepared, (item) => preflight(item, check));
  return yield* Effect.forEach(prepared, (item, index) =>
    Effect.gen(function* () {
      const written = writes[index] === true;
      if (written) {
        yield* AtomicFile.write(item.output, item.code);
      }
      return { kind: item.kind, reused: item.reused, written };
    }),
  );
});
