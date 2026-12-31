/**
 * Parse device and package mise configuration into typed composition sources
 * and validated dotfile declarations.
 */
import { Data, Effect, FileSystem, Path, Schema } from "effect";

export type CompositionFailureReason =
  | "InvalidDevice"
  | "InvalidTOML"
  | "InvalidConfig"
  | "InvalidDotfileTarget"
  | "DotfileCollision"
  | "ToolCollision"
  | "VariableCollision"
  | "MissingManifest"
  | "MissingSource"
  | "UnsupportedDotfile"
  | "UnsafeSource"
  | "IOFailure";
export class CompositionError extends Data.TaggedError("CompositionError")<{
  readonly reason: CompositionFailureReason;
  readonly detail: string;
  readonly sources?: readonly string[];
  readonly details?: readonly string[];
}> {}

export type ComposedPackage = {
  readonly name: string;
  readonly kind: "package" | "user";
  readonly directory: string;
  readonly manifest: string;
  readonly dotfiles: readonly string[];
  readonly tools: readonly string[];
  readonly vars: readonly string[];
};
export type ComposedDotfile = {
  readonly target: string;
  readonly path: string;
  readonly owner: string;
  readonly source?: string;
  readonly content?: string;
  readonly mode?: string;
  readonly merge?: boolean;
  readonly resolvedSource?: string;
};
export type ComposedTool = {
  readonly name: string;
  readonly owners: readonly string[];
  readonly declaration: Schema.Json;
};
export type ComposedVariable = {
  readonly name: string;
  readonly owners: readonly string[];
  readonly value: Schema.Json;
};
export type DevicePlan = {
  readonly device: { readonly name: string; readonly directory: string; readonly manifest: string };
  readonly packages: readonly ComposedPackage[];
  readonly dotfiles: readonly ComposedDotfile[];
  readonly tools: readonly ComposedTool[];
  readonly vars: readonly ComposedVariable[];
  readonly digest: string;
};
export type CompositionOptions = { readonly discoveryOrder?: "ascending" | "descending" };
export type UnsupportedDotfileReason = "external-source" | "unsupported-mode" | "unsupported-merge";
export type UnsupportedDotfile = {
  readonly target: string;
  readonly reason: UnsupportedDotfileReason;
};
export type MaterializeOptions = { readonly skipUnsupported?: boolean };

const homePrefix = "~/";
export const absent = { tag: "absent" } as const;
export type Absent = typeof absent;
export const isAbsent = (value: unknown): value is Absent => value === absent;

const dotfileValueSchema = Schema.Union([
  Schema.String,
  Schema.Struct({
    source: Schema.optionalKey(Schema.String),
    content: Schema.optionalKey(Schema.String),
    mode: Schema.optionalKey(Schema.String),
    merge: Schema.optionalKey(Schema.Boolean),
  }),
]);
const configSchema = Schema.Struct({
  dotfiles: Schema.optionalKey(Schema.Record(Schema.String, dotfileValueSchema)),
  tools: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
  vars: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
});
type ParsedConfig = typeof configSchema.Type;
export type Source = {
  readonly owner: string;
  readonly kind: "device" | "package" | "user";
  readonly directory: string;
  readonly manifest: string;
  readonly config: ParsedConfig;
};
export type Ctx = { readonly fs: FileSystem.FileSystem; readonly path: Path.Path };
export type DotfileValue = NonNullable<ParsedConfig["dotfiles"]>[string];

export const fail = (
  reason: CompositionFailureReason,
  detail: string,
  sources?: readonly string[],
): Effect.Effect<never, CompositionError> =>
  Effect.fail(
    new CompositionError(sources === undefined ? { reason, detail } : { reason, detail, sources }),
  );
export const failWith = (error: {
  readonly reason: CompositionFailureReason;
  readonly detail: string;
  readonly sources?: readonly string[];
  readonly details?: readonly string[];
}): Effect.Effect<never, CompositionError> => Effect.fail(new CompositionError(error));
const io = (cause: unknown) => new CompositionError({ reason: "IOFailure", detail: String(cause) });
export const guard = <Value, Failure, Requirements>(
  effect: Effect.Effect<Value, Failure, Requirements>,
): Effect.Effect<Value, CompositionError, Requirements> => effect.pipe(Effect.mapError(io));
export const context: Effect.Effect<Ctx, never, FileSystem.FileSystem | Path.Path> = Effect.gen(
  function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    return { fs, path } satisfies Ctx;
  },
);
export const statOf = (
  ctx: Ctx,
  file: string,
): Effect.Effect<FileSystem.File.Info | Absent, CompositionError> =>
  ctx.fs.lstat(file).pipe(
    Effect.catchIf(
      (error) => error.reason._tag === "NotFound",
      () => Effect.succeed(absent),
    ),
    guard,
  );

const parseToml = (file: string, text: string) =>
  Effect.try({
    try: () => Bun.TOML.parse(text),
    catch: (cause) =>
      new CompositionError({ reason: "InvalidTOML", detail: `${file}: ${String(cause)}` }),
  }).pipe(
    Effect.flatMap((parsed) =>
      Schema.decodeUnknownEffect(configSchema)(parsed).pipe(
        Effect.mapError(
          (cause) =>
            new CompositionError({ reason: "InvalidConfig", detail: `${file}: ${String(cause)}` }),
        ),
      ),
    ),
  );
export const readConfig = Effect.fn("Composition.readConfig")(function* (ctx: Ctx, file: string) {
  const text = yield* guard(ctx.fs.readFileString(file));
  return yield* parseToml(file, text);
});

const normalizeTarget = (target: string): string | Absent => {
  if (!target.startsWith(homePrefix)) {
    return absent;
  }
  const relative = target.slice(homePrefix.length);
  const segments = relative.split("/");
  const valid =
    relative.length > 0 &&
    !relative.includes("\0") &&
    !relative.includes("\\") &&
    segments.every((segment) => segment !== "" && segment !== "." && segment !== "..");
  return valid ? relative : absent;
};

export const parseDotfile = Effect.fn("Composition.parseDotfile")(function* (
  ctx: Ctx,
  {
    source,
    target,
    value,
  }: { readonly source: Source; readonly target: string; readonly value: DotfileValue },
) {
  const relative = normalizeTarget(target);
  if (isAbsent(relative)) {
    return yield* fail(
      "InvalidDotfileTarget",
      `Invalid dotfile target ${target} in ${source.owner}`,
      [source.owner],
    );
  }
  const entry = typeof value === "string" ? { source: value } : value;
  if ((entry.source === undefined) === (entry.content === undefined)) {
    return yield* fail(
      "InvalidConfig",
      `Dotfile ${target} needs exactly one of source or content`,
      [source.owner],
    );
  }
  const external =
    entry.source === undefined ||
    entry.source.startsWith(homePrefix) ||
    ctx.path.isAbsolute(entry.source);
  const resolvedSource = external ? absent : ctx.path.resolve(source.directory, entry.source ?? "");
  return {
    target,
    path: relative,
    owner: source.owner,
    ...(entry.source === undefined ? {} : { source: entry.source }),
    ...(entry.content === undefined ? {} : { content: entry.content }),
    ...(entry.mode === undefined ? {} : { mode: entry.mode }),
    ...(entry.merge === undefined ? {} : { merge: entry.merge }),
    ...(isAbsent(resolvedSource) ? {} : { resolvedSource }),
  } satisfies ComposedDotfile;
});
