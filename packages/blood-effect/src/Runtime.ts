/**
 * Shared lifetime and error handling for compiler-generated Blood services.
 */
import { Data, Effect, Schema } from "effect";
import type { Scope } from "effect";
import { ptr } from "bun:ffi";
// oxlint-disable-next-line import/no-nodejs-modules -- Bun implements intrinsic ArrayBuffer brand checks through util.types.
import { types } from "node:util";

export class BloodError extends Data.TaggedError("BloodError")<{
  readonly operation: string;
  readonly cause: unknown;
  readonly trap?: number;
}> {
  public override get message(): string {
    return this.trap === undefined
      ? `Blood failed to ${this.operation}`
      : `Blood trapped during ${this.operation} (code ${this.trap})`;
  }
}

type Runtime = {
  readonly blood_thread_enter: () => number;
  readonly blood_thread_leave: () => void;
  readonly blood_last_trap_code: () => number;
};

export const contract = <Input extends Schema.Top, Result extends Schema.Top>(
  input: Input,
  result: Result,
): {
  readonly input: Input;
  readonly result: Result;
  readonly accepts: (value: unknown) => boolean;
  readonly returns: (value: unknown) => boolean;
} => ({
  input,
  result,
  accepts: Schema.is(input),
  returns: Schema.is(result),
});

export type Invoke = <Input, Value>(
  operation: string,
  call: {
    readonly read: () => Input;
    readonly run: (input: Input) => Value;
    readonly contract: {
      readonly accepts: (input: Input) => boolean;
      readonly returns: (value: Value) => boolean;
    };
  },
) => Effect.Effect<Value, BloodError>;

const attempt = <Value>(operation: string, run: () => Value) =>
  Effect.try({ try: run, catch: (cause) => new BloodError({ operation, cause }) });

// Do not yield between checking the scope, capturing the caller's possibly
// accessor-backed arguments, checking them, invoking Blood and reading its
// trap. Zero is both a valid result and the sentinel on a refused call.
const checked =
  (runtime: Runtime, active: () => boolean): Invoke =>
  (operation, { read, run, contract: schema }) =>
    attempt(operation, () => {
      if (!active()) {
        return Effect.fail(new BloodError({ operation, cause: "Scope closed" }));
      }
      const input = read();
      if (!schema.accepts(input) || !active()) {
        return Effect.fail(
          new BloodError({
            operation,
            cause: active() ? "Invalid native arguments" : "Scope closed",
          }),
        );
      }
      const value = run(input);
      const trap = runtime.blood_last_trap_code();
      if (trap !== 0) {
        return Effect.fail(new BloodError({ operation, trap, cause: "Native trap" }));
      }
      return schema.returns(value)
        ? Effect.succeed(value)
        : Effect.fail(new BloodError({ operation, cause: "Invalid native result" }));
    }).pipe(Effect.flatten);

// A Bun worker runs on one thread. Overlapping scopes share one registration
// per library on that thread. The loaded image owns thread-local state and
// stays resident, but a service from a closed scope can no longer call it.
export const library = <Symbols extends Runtime, Api>(
  load: () => Symbols,
  bind: (symbols: Symbols, invoke: Invoke) => Api,
): Effect.Effect<Api, BloodError, Scope.Scope> => {
  // Loading is synchronous. Keep a successful image resident, but do not
  // cache an unsuccessful dlopen across independent acquisitions.
  const cache: { image?: Symbols } = {};
  const loaded = attempt("load library", () => {
    cache.image ??= load();
    return cache.image;
  });
  let users = 0;
  return Effect.gen(function* () {
    const symbols = yield* loaded;
    const scope = yield* Effect.acquireRelease(
      attempt("enter thread", () => {
        const code = users === 0 ? symbols.blood_thread_enter() : 0;
        if (code === 0) {
          users += 1;
        }
        return code;
      }).pipe(
        Effect.flatMap((code) =>
          code === 0
            ? Effect.succeed({ active: true })
            : Effect.fail(new BloodError({ operation: "enter thread", cause: code })),
        ),
      ),
      (session) =>
        Effect.sync(() => {
          session.active = false;
          users -= 1;
          if (users === 0) {
            symbols.blood_thread_leave();
          }
        }),
    );
    return bind(
      symbols,
      checked(symbols, () => scope.active),
    );
  });
};

// Use the intrinsic typed-array getters. A view's prototype, toStringTag
// and length are all shadowable, but its native element kind and count aren't.
type View = new (length: number) => NodeJS.TypedArray;
export const isSlice = (value: unknown, kind: View): boolean =>
  types.isTypedArray(value) &&
  types.isArrayBuffer(Reflect.get(Uint8Array.prototype, "buffer", value)) &&
  Reflect.get(Uint8Array.prototype, Symbol.toStringTag, value) === kind.name;

// The C ABI counts elements. Bun refuses a pointer to an empty view and
// Blood explicitly accepts (NULL, 0).
export const slice = (value: NodeJS.TypedArray): readonly [NodeJS.TypedArray | null, bigint] => {
  const length = Reflect.get(Uint8Array.prototype, "length", value);
  // Detached and out-of-bounds views also report zero. The intrinsic
  // checks attachment and bounds even if there is no element to return.
  if (length === 0) {
    Uint8Array.prototype.at.call(value, 0);
  }
  // oxlint-disable-next-line unicorn/no-null -- The ABI requires a null pointer for an empty view.
  return [length === 0 ? null : value, BigInt(length)];
};

// Bun's numeric conversions can silently wrap or truncate values.
// One conversion slot per native constructor and worker. Primitive writes
// cannot call user code. Refuse coercion before touching the slot.
const slots = new WeakMap<View, NodeJS.TypedArray>();
export const isScalar = (value: unknown, view: View): boolean => {
  const slot = slots.get(view) ?? new view(1);
  if (typeof value !== typeof slot[0]) {
    return false;
  }
  slots.set(view, slot);
  if (typeof value !== "number" && typeof value !== "bigint") {
    return false;
  }
  slot[0] = value;
  return Object.is(slot[0], value);
};

// Separate ArrayBuffers can alias one native allocation. Compare addresses
// after checking the intrinsic byte lengths. Bun refuses empty pointers.
export const disjoint = (left: NodeJS.TypedArray, right: NodeJS.TypedArray): boolean => {
  const leftBytes: number = Reflect.get(Uint8Array.prototype, "byteLength", left);
  const rightBytes: number = Reflect.get(Uint8Array.prototype, "byteLength", right);
  if (leftBytes === 0 || rightBytes === 0) {
    return true;
  }
  const distance = ptr(right) - ptr(left);
  return distance >= leftBytes || distance <= -rightBytes;
};

export const scalarSchema = <ArrayView extends NodeJS.TypedArray>(
  view: new (length: number) => ArrayView,
): Schema.declare<ArrayView[number]> =>
  Schema.declare((value): value is ArrayView[number] => isScalar(value, view));

export const viewSchema = <ArrayView extends NodeJS.TypedArray>(
  view: new (length: number) => ArrayView,
): Schema.declare<ArrayView> => Schema.declare((value): value is ArrayView => isSlice(value, view));
