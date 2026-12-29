/**
 * Decode Clang's view of the public declarations in a Blood C header.
 */
import { Data, Effect, Schema } from "effect";

export class InvalidExport extends Data.TaggedError("InvalidExport")<{
  readonly message: string;
}> {}

const identifier = Schema.String.check(Schema.isPattern(/^[A-Za-z_]\w*$/u));
const parameter = Schema.Struct({
  name: identifier,
  kind: Schema.Literal("ParmVarDecl"),
  type: Schema.Struct({ qualType: Schema.String }),
});
const declaration = Schema.Struct({
  name: identifier,
  storageClass: Schema.Literal("extern"),
  type: Schema.Struct({ qualType: Schema.String }),
  inner: Schema.optional(Schema.Array(parameter)),
});
const location = Schema.Struct({ includedFrom: Schema.optional(Schema.Unknown) });
const astNode = Schema.StructWithRest(
  Schema.Struct({ kind: Schema.String, loc: Schema.optional(location) }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);
const translation = Schema.Struct({
  kind: Schema.Literal("TranslationUnitDecl"),
  inner: Schema.Array(astNode),
});

// Only scalar values and Blood slices have lossless mappings here. Reject
// pointers, structs, callbacks, and variadic exports instead of guessing.
const scalars = new Map<string, readonly [string, string, string]>([
  ["int8_t", ["i8", "number", "Int8Array"]],
  ["uint8_t", ["u8", "number", "Uint8Array"]],
  ["int16_t", ["i16", "number", "Int16Array"]],
  ["uint16_t", ["u16", "number", "Uint16Array"]],
  ["int32_t", ["i32", "number", "Int32Array"]],
  ["uint32_t", ["u32", "number", "Uint32Array"]],
  ["int64_t", ["i64", "bigint", "BigInt64Array"]],
  ["uint64_t", ["u64", "bigint", "BigUint64Array"]],
  ["float", ["f32", "number", "Float32Array"]],
  ["double", ["f64", "number", "Float64Array"]],
] as const);

type Input = {
  readonly name: string;
  readonly type: string;
  readonly abi: string;
  readonly slice: boolean;
};
export type Signature = {
  readonly name: string;
  readonly parameters: readonly Input[];
  readonly returns: string;
};
const bad = (name: string, type: string) =>
  new InvalidExport({ message: `Unsupported Blood ABI for ${name} (${type})` });

type Param = typeof parameter.Type;
const input = Effect.fn(function* (name: string, param: Param, next: Param | undefined) {
  const raw = param.type.qualType;
  const scalar = scalars.get(raw.replace(/^const /u, "").replace(/ \*$/u, ""));
  if (scalar === undefined) {
    return yield* bad(name, raw);
  }
  if (!raw.endsWith(" *")) {
    return { name: param.name, type: scalar[1], abi: scalar[0], slice: false };
  }
  const base = param.name.replace(/_ptr$/u, "");
  if (
    !base ||
    base === param.name ||
    next?.name !== `${base}_len` ||
    next.type.qualType !== "size_t"
  ) {
    return yield* bad(name, `unpaired ${param.name}`);
  }
  return { name: base, type: scalar[2], abi: "ptr", slice: true };
});

const inputs = Effect.fn(function* (name: string, params: readonly Param[]) {
  const result: Input[] = [];
  const iterator = params.values();
  for (const param of iterator) {
    const item = yield* input(
      name,
      param,
      param.type.qualType.endsWith(" *") ? iterator.next().value : undefined,
    );
    if (result.some((previous) => previous.name === item.name)) {
      return yield* bad(name, `duplicate parameter ${item.name}`);
    }
    result.push(item);
  }
  return result;
});

const signature = Effect.fn(function* (entry: unknown) {
  const fn = yield* Schema.decodeUnknownEffect(declaration)(entry);
  const type = fn.type.qualType;
  const result = type.split(" (")[0] ?? "";
  const returns = result === "void" ? result : scalars.get(result)?.[0];
  if (
    returns === undefined ||
    type.includes("...") ||
    type.includes("(*") ||
    fn.name === "__proto__"
  ) {
    return yield* bad(fn.name, type);
  }
  const parameters = yield* inputs(fn.name, fn.inner ?? []);
  return { name: fn.name, parameters, returns };
});

const runtime = new Map([
  ["blood_thread_enter", "i32"],
  ["blood_thread_leave", "void"],
  ["blood_last_trap_code", "i32"],
]);

export const isRuntime = (name: string): boolean => runtime.has(name);

export const exportsOf = Effect.fn("bloodEffect.exportsOf")(function* (text: string) {
  const tree = yield* Schema.decodeEffect(Schema.fromJsonString(translation))(text);
  const declarations = tree.inner.filter(
    (node) =>
      node.kind === "FunctionDecl" &&
      node.loc?.includedFrom === undefined &&
      node["name"] !== "blood_last_trap_msg" &&
      node["name"] !== "blood_cdylib_last_trap",
  );
  const entries = yield* Effect.forEach(declarations, (entry) => signature(entry));
  for (const [name, returns] of runtime) {
    const fn = entries.find((item) => item.name === name);
    if (fn?.returns !== returns || fn.parameters.length > 0) {
      return yield* bad(name, "missing or incompatible runtime");
    }
  }
  if (
    entries.length === runtime.size ||
    new Set(entries.map(({ name }) => name)).size !== entries.length
  ) {
    return yield* new InvalidExport({ message: "Expected unique Blood exports in the header" });
  }
  return entries;
});
