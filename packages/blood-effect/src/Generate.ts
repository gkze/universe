/**
 * Source generation runs only at build time. The emitted module opens its
 * shared library lazily when the consumer provides the generated layer.
 */
import { Effect, FileSystem, Path, Stream } from "effect";
import { InvalidExport, exportsOf } from "#Exports";
import { AtomicFile } from "effected/files/AtomicFile";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";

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
  const ast = yield* Run.text(ChildProcess.make(clang, args, { stdin: "ignore" }), { trim: false });
  return yield* exportsOf(ast);
});

const utf8 = new TextEncoder();
const format = (text: string) => {
  const stdin = Stream.make(utf8.encode(text));
  return Run.text(
    ChildProcess.make("oxfmt", ["--stdin-filepath=Bindings.ts"], {
      stdin,
    }),
    { trim: false },
  );
};

type Options = {
  readonly header: string;
  readonly library: string;
  readonly output: string;
  readonly check: boolean;
};
// Loading a CLI command must not start the compiler or load its AST modules.
const emitter = Effect.tryPromise({
  // oxlint-disable-next-line typescript/promise-function-async -- Effect consumes the dynamic import directly.
  try: () => import("#Emit"),
  catch: (cause) => new InvalidExport({ message: `Cannot load tsrs. ${String(cause)}` }),
});
const serviceName = Effect.fn("bloodEffect.serviceName")(function* (output: string) {
  const path = yield* Path.Path;
  const service = path.basename(output, ".ts");
  if (!output.endsWith(".ts") || !/^[A-Z][A-Za-z0-9]*$/u.test(service)) {
    return yield* new InvalidExport({
      message: "Choose a unique PascalCase TypeScript filename for the service",
    });
  }
  return service;
});
const render = Effect.fn("bloodEffect.render")(function* (options: Options) {
  const path = yield* Path.Path;
  const service = yield* serviceName(options.output);
  const library = path.relative(
    path.dirname(path.resolve(options.output)),
    path.resolve(options.library),
  );
  const declarations = yield* inspect(path.resolve(options.header));
  const url = library
    .split(path.sep)
    .map((part) => encodeURIComponent(part))
    .join("/");
  const { emit } = yield* emitter;
  return yield* emit(declarations, service, url).pipe(Effect.flatMap(format));
});

export const generate = Effect.fn("bloodEffect.generate")(function* (options: Options) {
  const fs = yield* FileSystem.FileSystem;
  const code = yield* render(options);
  if (options.check) {
    if ((yield* fs.readFileString(options.output)) !== code) {
      yield* new InvalidExport({
        message: `Stale Blood service ${options.output}. Regenerate the bindings.`,
      });
    }
  } else {
    yield* AtomicFile.write(options.output, code);
  }
});
