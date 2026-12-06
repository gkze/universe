/**
 * Minimal Web-API shims (`TextEncoder`, `TextDecoder`, `queueMicrotask`) for
 * Tangram's embedded JavaScript runtime.
 *
 * Called by `src/effect-bundle.ts` so these globals exist before Effect's
 * modules evaluate top-level `new TextEncoder()` / `new TextDecoder()`
 * expressions.
 */

type TangramUtf8 = {
  readonly encode: (input: string) => Uint8Array;
  readonly decode: (input: Uint8Array) => string;
};

type Callable = (...args: readonly unknown[]) => unknown;

const isCallable = (value: unknown): value is Callable => typeof value === "function";

const getObjectProperty = (target: object, key: string): object | undefined => {
  const value: unknown = Reflect.get(target, key);
  return typeof value === "object" && value !== null ? value : undefined;
};

const getCallableProperty = (target: object, key: string): Callable | undefined => {
  const value: unknown = Reflect.get(target, key);
  return isCallable(value) ? value : undefined;
};

const readTangramUtf8 = (): TangramUtf8 | undefined => {
  const tgGlobal = getObjectProperty(globalThis, "tg");
  const encoding = tgGlobal ? getObjectProperty(tgGlobal, "encoding") : undefined;
  const utf8 = encoding ? getObjectProperty(encoding, "utf8") : undefined;
  if (!utf8) {
    return undefined;
  }
  const encodeFn = getCallableProperty(utf8, "encode");
  const decodeFn = getCallableProperty(utf8, "decode");
  if (!encodeFn || !decodeFn) {
    return undefined;
  }
  return {
    encode: (input: string) => {
      const result = Reflect.apply(encodeFn, utf8, [input]);
      return result instanceof Uint8Array ? result : new Uint8Array();
    },
    decode: (input: Uint8Array) => {
      const result = Reflect.apply(decodeFn, utf8, [input]);
      return typeof result === "string" ? result : "";
    },
  };
};

class TangramTextEncoder {
  public readonly encoding = "utf8";

  public encode(input = ""): Uint8Array {
    if (this.encoding.length === 0) {
      return new Uint8Array();
    }
    const utf8 = readTangramUtf8();
    return utf8 ? utf8.encode(input) : new Uint8Array();
  }
}

class TangramTextDecoder {
  public readonly encoding = "utf8";

  public decode(input?: Uint8Array): string {
    if (!input || this.encoding.length === 0) {
      return "";
    }
    const utf8 = readTangramUtf8();
    return utf8 ? utf8.decode(input) : "";
  }
}

const scheduleMicrotask = (task: () => void): void => {
  void Promise.resolve().then(() => {
    task();
    return true;
  });
};

/**
 * Install minimal Web-API shims (`TextEncoder`, `TextDecoder`,
 * `queueMicrotask`) when running inside Tangram's embedded JS isolate.
 */
const installTangramShims = (): void => {
  if (Reflect.get(globalThis, "TextEncoder") === undefined) {
    Reflect.set(globalThis, "TextEncoder", TangramTextEncoder);
  }
  if (Reflect.get(globalThis, "TextDecoder") === undefined) {
    Reflect.set(globalThis, "TextDecoder", TangramTextDecoder);
  }
  if (Reflect.get(globalThis, "queueMicrotask") === undefined) {
    Reflect.set(globalThis, "queueMicrotask", scheduleMicrotask);
  }
};

// Must run during module evaluation: ESM evaluates imports in order before the
// importing module's body executes, so `effect-bundle.ts` imports this module
// before `export * from "effect"` evaluates top-level `new TextEncoder()`.
installTangramShims();

// oxlint-disable-next-line unicorn/require-module-specifiers -- marks this side-effect-only shim as an ES module for import/unambiguous without introducing an unused export under knip.
export {};
