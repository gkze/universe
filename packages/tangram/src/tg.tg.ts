/**
 * Typed Effect `Context.Service` + `Layer` bridge over Tangram's ambient `tg` API.
 *
 * - `TgService` exposes every Tangram primitive as an Effect requirement (`R`),
 *   so build programs in `src/graph.tg.ts` are pure Effect values decoupled
 *   from the ambient runtime.
 * - `TgLive` binds `TgService` to Tangram's native `tg` runtime.
 * - `makeTgMemory` provides a deterministic in-memory `TgService` `Layer` for
 *   testing graph logic without spawning sandboxed processes.
 * - `runTarget` provides `TgLive` and converts the Effect to a `Promise`
 *   strictly at the exported Tangram target boundary.
 */
import { Context, Data, Effect, Layer } from "./generated/effect.tg.ts";
import type * as ContextTypes from "./generated/types/Context.tg.ts";
import type * as EffectTypes from "./generated/types/Effect.tg.ts";
import type * as LayerTypes from "./generated/types/Layer.tg.ts";

/** Raised when a generic Tangram host primitive rejects. */
export class TangramError extends Data.TaggedError("TangramError")<{
  readonly operation: string;
  readonly cause: unknown;
}> {}

/** Raised when a sandboxed `tg.Command` fails during `tg.build`. */
export class CommandFailedError extends Data.TaggedError("CommandFailedError")<{
  readonly command: string;
  readonly cause: unknown;
}> {}

/** Raised when an artifact does not match the expected Tangram artifact kind. */
export class ArtifactExpectError extends Data.TaggedError("ArtifactExpectError")<{
  readonly expected: string;
  readonly actual: string;
}> {}

/** Union of all tagged errors produced by `TgService` operations. */
export type TgError = TangramError | CommandFailedError | ArtifactExpectError;

/** Effect service interface for Tangram's content-addressed runtime primitives. */
export interface TgShape {
  readonly file: (...args: Parameters<typeof tg.file>) => EffectTypes.Effect<tg.File, TangramError>;
  readonly directory: (
    ...args: Parameters<typeof tg.directory>
  ) => EffectTypes.Effect<tg.Directory, TangramError>;
  readonly symlink: (
    ...args: Parameters<typeof tg.symlink>
  ) => EffectTypes.Effect<tg.Symlink, TangramError>;
  readonly blob: (...args: Parameters<typeof tg.blob>) => EffectTypes.Effect<tg.Blob, TangramError>;
  readonly template: (
    ...args: Parameters<typeof tg.template>
  ) => EffectTypes.Effect<tg.Template, TangramError>;
  readonly command: (
    ...args: Parameters<typeof tg.command>
  ) => EffectTypes.Effect<tg.Command, TangramError>;
  readonly execCommand: (
    label: string,
    cmd: tg.Command.Arg,
  ) => EffectTypes.Effect<tg.Value, CommandFailedError>;
  readonly buildTarget: <A extends tg.Value, R extends tg.Value>(
    target: (arg: A) => Promise<R>,
    arg: A,
  ) => EffectTypes.Effect<R, TangramError>;
  readonly fileText: (f: tg.File) => EffectTypes.Effect<string, TangramError>;
  readonly checksum: (
    ...args: Parameters<typeof tg.checksum>
  ) => EffectTypes.Effect<tg.Checksum, TangramError>;
  readonly utf8Encode: (input: string) => EffectTypes.Effect<Uint8Array, TangramError>;
  readonly utf8Decode: (input: Uint8Array) => EffectTypes.Effect<string, TangramError>;
  readonly expectFile: (value: unknown) => EffectTypes.Effect<tg.File, ArtifactExpectError>;
}

/** Effect `Context.Service` tag for Tangram runtime operations. */
export const TgService: ContextTypes.Service<TgShape, TgShape> = Context.Service<TgShape>(
  "universe/tangram/TgService",
);

const wrap = <A>(
  operation: string,
  thunk: () => PromiseLike<A>,
): EffectTypes.Effect<A, TangramError> =>
  Effect.tryPromise({
    try: () => Promise.resolve(thunk()),
    catch: (cause) => new TangramError({ operation, cause }),
  });

/** Live `Layer` backed by Tangram's ambient `tg` runtime. */
export const TgLive: LayerTypes.Layer<TgShape> = Layer.succeed(TgService, {
  file: (...args) => wrap("tg.file", () => tg.file(...args)),
  directory: (...args) => wrap("tg.directory", () => tg.directory(...args)),
  symlink: (...args) => wrap("tg.symlink", () => tg.symlink(...args)),
  blob: (...args) => wrap("tg.blob", () => tg.blob(...args)),
  template: (...args) => wrap("tg.template", () => tg.template(...args)),
  command: (...args) => wrap("tg.command", () => tg.command(...args)),
  execCommand: (label, cmd) =>
    Effect.tryPromise({
      try: () => Promise.resolve(tg.build(tg.command(cmd))),
      catch: (cause) => new CommandFailedError({ command: label, cause }),
    }),
  buildTarget: <A extends tg.Value, R extends tg.Value>(target: (arg: A) => Promise<R>, arg: A) =>
    wrap("tg.build(target)", () =>
      (tg.build as unknown as (fn: (input: A) => Promise<R>, input: A) => Promise<R>)(target, arg),
    ),
  fileText: (f) => wrap("tg.File.text", () => f.text),
  checksum: (...args) => wrap("tg.checksum", () => tg.checksum(...args)),
  utf8Encode: (input) =>
    Effect.try({
      try: () => tg.encoding.utf8.encode(input),
      catch: (cause) => new TangramError({ operation: "tg.encoding.utf8.encode", cause }),
    }),
  utf8Decode: (input) =>
    Effect.try({
      try: () => tg.encoding.utf8.decode(input),
      catch: (cause) => new TangramError({ operation: "tg.encoding.utf8.decode", cause }),
    }),
  expectFile: (value) =>
    value instanceof tg.File
      ? Effect.succeed(value)
      : Effect.fail(new ArtifactExpectError({ expected: "tg.File", actual: typeof value })),
});

/** Recorded state captured by an in-memory `TgMemory` test layer. */
export interface TgMemoryState {
  readonly files: Map<string, string>;
  readonly commands: Array<{ readonly label: string; readonly cmd: tg.Command.Arg }>;
  readonly targets: Array<unknown>;
}

/** Optional command failure hook for `makeTgMemory`. */
export interface TgMemoryOptions {
  readonly onExecCommand?: (
    label: string,
    cmd: tg.Command.Arg,
  ) => EffectTypes.Effect<tg.Value, CommandFailedError>;
}

/**
 * Create a pure in-memory `TgService` `Layer` + inspectable state for testing
 * Effect-over-Tangram programs without executing sandboxed processes.
 */
export const makeTgMemory = (
  options?: TgMemoryOptions,
): { readonly layer: LayerTypes.Layer<TgShape>; readonly state: TgMemoryState } => {
  let seq = 0;
  const files = new Map<string, string>();
  const commands: Array<{ readonly label: string; readonly cmd: tg.Command.Arg }> = [];
  const targets: Array<unknown> = [];

  const nextId = (prefix: string): string => `${prefix}_mem_${++seq}`;

  const impl: TgShape = {
    file: (...args) =>
      Effect.sync(() => {
        const id = nextId("fil");
        const text = typeof args[0] === "string" ? args[0] : "";
        files.set(id, text);
        return { id, text: Promise.resolve(text) } as unknown as tg.File;
      }),
    directory: (...args) =>
      Effect.sync(() => {
        const id = nextId("dir");
        const entries = (args[0] ?? {}) as Record<string, tg.Artifact>;
        return {
          id,
          entries: Promise.resolve(entries),
          get: (key: string) => Promise.resolve(entries[key]),
        } as unknown as tg.Directory;
      }),
    symlink: (...args) => Effect.sync(() => ({ id: nextId("sym"), args }) as unknown as tg.Symlink),
    blob: (...args) => Effect.sync(() => ({ id: nextId("blb"), args }) as unknown as tg.Blob),
    template: (...args) =>
      Effect.sync(() => ({ id: nextId("tpl"), components: args }) as unknown as tg.Template),
    command: (...args) => Effect.sync(() => ({ id: nextId("cmd"), args }) as unknown as tg.Command),
    execCommand: (label, cmd) => {
      commands.push({ label, cmd });
      if (options?.onExecCommand !== undefined) {
        return options.onExecCommand(label, cmd);
      }
      return Effect.succeed(undefined as unknown as tg.Value);
    },
    buildTarget: <A extends tg.Value, R extends tg.Value>(
      target: (arg: A) => Promise<R>,
      arg: A,
    ) => {
      targets.push(arg);
      return wrap("tg.memory.buildTarget", () => target(arg));
    },
    fileText: (f) =>
      Effect.sync(() => {
        const id = (f as unknown as { readonly id?: string }).id ?? "";
        return files.get(id) ?? "";
      }),
    checksum: (...args) => Effect.sync(() => `sha256:mem_${String(args[0]).length}` as tg.Checksum),
    utf8Encode: (input) =>
      Effect.sync(() =>
        typeof tg !== "undefined"
          ? tg.encoding.utf8.encode(input)
          : Uint8Array.from(input, (ch) => ch.charCodeAt(0)),
      ),
    utf8Decode: (input) =>
      Effect.sync(() =>
        typeof tg !== "undefined"
          ? tg.encoding.utf8.decode(input)
          : Array.from(input, (byte) => String.fromCharCode(byte)).join(""),
      ),
    expectFile: (value) => {
      const id =
        typeof value === "object" && value !== null && "id" in value
          ? String((value as { readonly id: unknown }).id)
          : "";
      return id.startsWith("fil_")
        ? Effect.succeed(value as tg.File)
        : Effect.fail(new ArtifactExpectError({ expected: "tg.File", actual: typeof value }));
    },
  };

  return {
    layer: Layer.succeed(TgService, impl),
    state: { files, commands, targets },
  };
};

/** Create a content-addressed `tg.File` via `TgService`. */
export const file = (
  ...args: Parameters<typeof tg.file>
): EffectTypes.Effect<tg.File, TangramError, TgShape> =>
  Effect.flatMap(TgService, (rt) => rt.file(...args));

/** Create a content-addressed `tg.Directory` via `TgService`. */
export const directory = (
  ...args: Parameters<typeof tg.directory>
): EffectTypes.Effect<tg.Directory, TangramError, TgShape> =>
  Effect.flatMap(TgService, (rt) => rt.directory(...args));

/** Create a content-addressed `tg.Symlink` via `TgService`. */
export const symlink = (
  ...args: Parameters<typeof tg.symlink>
): EffectTypes.Effect<tg.Symlink, TangramError, TgShape> =>
  Effect.flatMap(TgService, (rt) => rt.symlink(...args));

/** Create a content-addressed `tg.Blob` via `TgService`. */
export const blob = (
  ...args: Parameters<typeof tg.blob>
): EffectTypes.Effect<tg.Blob, TangramError, TgShape> =>
  Effect.flatMap(TgService, (rt) => rt.blob(...args));

/** Build a `tg.Template` via `TgService`. */
export const template = (
  ...args: Parameters<typeof tg.template>
): EffectTypes.Effect<tg.Template, TangramError, TgShape> =>
  Effect.flatMap(TgService, (rt) => rt.template(...args));

/** Construct a `tg.Command` via `TgService`. */
export const command = (
  ...args: Parameters<typeof tg.command>
): EffectTypes.Effect<tg.Command, TangramError, TgShape> =>
  Effect.flatMap(TgService, (rt) => rt.command(...args));

/** Execute a `tg.Command` inside Tangram's memoized sandbox via `TgService`. */
export const execCommand = (
  label: string,
  cmd: tg.Command.Arg,
): EffectTypes.Effect<tg.Value, CommandFailedError, TgShape> =>
  Effect.flatMap(TgService, (rt) => rt.execCommand(label, cmd));

/** Memoize a Tangram target function call via `TgService`. */
export const buildTarget = <A extends tg.Value, R extends tg.Value>(
  target: (arg: A) => Promise<R>,
  arg: A,
): EffectTypes.Effect<R, TangramError, TgShape> =>
  Effect.flatMap(TgService, (rt) => rt.buildTarget(target, arg));

/** Read a `tg.File` as UTF-8 text via `TgService`. */
export const fileText = (f: tg.File): EffectTypes.Effect<string, TangramError, TgShape> =>
  Effect.flatMap(TgService, (rt) => rt.fileText(f));

/** Compute a cryptographic checksum via `TgService`. */
export const checksum = (
  ...args: Parameters<typeof tg.checksum>
): EffectTypes.Effect<tg.Checksum, TangramError, TgShape> =>
  Effect.flatMap(TgService, (rt) => rt.checksum(...args));

/** Encode a UTF-8 string into bytes via `TgService`. */
export const utf8Encode = (input: string): EffectTypes.Effect<Uint8Array, TangramError, TgShape> =>
  Effect.flatMap(TgService, (rt) => rt.utf8Encode(input));

/** Decode UTF-8 bytes into a string via `TgService`. */
export const utf8Decode = (input: Uint8Array): EffectTypes.Effect<string, TangramError, TgShape> =>
  Effect.flatMap(TgService, (rt) => rt.utf8Decode(input));

/** Narrow an unknown artifact to `tg.File` via `TgService`, failing with `ArtifactExpectError`. */
export const expectFile = (
  value: unknown,
): EffectTypes.Effect<tg.File, ArtifactExpectError, TgShape> =>
  Effect.flatMap(TgService, (rt) => rt.expectFile(value));

/**
 * Execute an Effect program requiring `TgService` at an exported Tangram target boundary.
 *
 * Provides `TgLive` and bridges Effect into Tangram's `Promise`-based target engine.
 */
export const runTarget = <A, E>(program: EffectTypes.Effect<A, E, TgShape>): Promise<A> =>
  Effect.runPromise(Effect.provide(program, TgLive));
