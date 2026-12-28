// The public "meerkat" module for rule code, built on Effect.
//
// Loaded as an ES module by MemoryLoader ("meerkat:api"). Connects rule code's
// Effect handlers to runtime.js's low-level Deno/Rust op bridge.

import { Cause, Context, Data, Effect, Exit, Logger, Option, References, Schema } from "effect";

const bridge = globalThis[Symbol.for("meerkat.api")];

export class MeerkatEffectError extends Data.TaggedError("MeerkatEffectError") {}

// ------------------------------------------------------------------ services

export class State extends Context.Service()("meerkat/State") {}
export class Notify extends Context.Service()("meerkat/Notify") {}
export class ProcessSignal extends Context.Service()("meerkat/ProcessSignal") {}
export class ProcessPriority extends Context.Service()("meerkat/ProcessPriority") {}
export class Exec extends Context.Service()("meerkat/Exec") {}
export class Http extends Context.Service()("meerkat/Http") {}
export class Store extends Context.Service()("meerkat/Store") {}
export class Power extends Context.Service()("meerkat/Power") {}
export class Audio extends Context.Service()("meerkat/Audio") {}
export class AppsOpen extends Context.Service()("meerkat/AppsOpen") {}
export class AppsControl extends Context.Service()("meerkat/AppsControl") {}
export class Urls extends Context.Service()("meerkat/Urls") {}
export class Volumes extends Context.Service()("meerkat/Volumes") {}
export class FilesTrash extends Context.Service()("meerkat/FilesTrash") {}
export class FilesTag extends Context.Service()("meerkat/FilesTag") {}
export class Defaults extends Context.Service()("meerkat/Defaults") {}
export class Shortcuts extends Context.Service()("meerkat/Shortcuts") {}
export class Wifi extends Context.Service()("meerkat/Wifi") {}
export class ClipboardRead extends Context.Service()("meerkat/ClipboardRead") {}
export class ClipboardWrite extends Context.Service()("meerkat/ClipboardWrite") {}
export class Windows extends Context.Service()("meerkat/Windows") {}
export class Appearance extends Context.Service()("meerkat/Appearance") {}

const SERVICES = Object.freeze({
  __proto__: null,
  State,
  Notify,
  ProcessSignal,
  ProcessPriority,
  Exec,
  Http,
  Store,
  Power,
  Audio,
  AppsOpen,
  AppsControl,
  Urls,
  Volumes,
  FilesTrash,
  FilesTag,
  Defaults,
  Shortcuts,
  Wifi,
  ClipboardRead,
  ClipboardWrite,
  Windows,
  Appearance,
});

// ------------------------------------------------------------------- logging

const mapLevel = (logLevel) => {
  switch (logLevel) {
    case "Trace":
    case "Debug":
      return "debug";
    case "Info":
      return "info";
    case "Warn":
      return "warn";
    default:
      return "error";
  }
};

const makeLogger = (ruleId) =>
  Logger.make(({ logLevel, message }) => {
    const items = Array.isArray(message) ? message : [message];
    bridge.log(ruleId, mapLevel(logLevel), bridge.formatValues(items));
  });

// ------------------------------------------------------------- effect bridge

const toEffectError = (kind) => (error) =>
  new MeerkatEffectError({
    kind,
    message: error instanceof Error ? error.message : String(error),
  });

const invokeDaemonEffect = (call, kind, fields) =>
  Effect.tryPromise({
    try: () => call(kind, fields),
    catch: toEffectError(kind),
  });

const makeMethod = (call, entry) => {
  const { kind, arguments: names, result, schema } = entry;

  if (schema === "decode") {
    return (...values) => {
      const fields = { __proto__: null };
      for (let index = 0; index < names.length; index += 1) {
        if (values[index] !== undefined) fields[names[index]] = values[index];
      }
      const targetSchema = values[names.length];
      return Effect.flatMap(invokeDaemonEffect(call, kind, fields), (raw) =>
        raw.found
          ? Effect.map(Schema.decodeUnknownEffect(targetSchema)(raw.value), Option.some)
          : Effect.succeed(Option.none()),
      );
    };
  }

  if (schema === "encode") {
    return (...values) => {
      const fields = { __proto__: null };
      for (let index = 0; index < names.length - 1; index += 1) {
        if (values[index] !== undefined) fields[names[index]] = values[index];
      }
      const valueField = names[names.length - 1];
      const rawValue = values[names.length - 1];
      const targetSchema = values[names.length];
      return Effect.flatMap(Schema.encodeEffect(targetSchema)(rawValue), (encoded) => {
        fields[valueField] = encoded;
        return Effect.asVoid(invokeDaemonEffect(call, kind, fields));
      });
    };
  }

  return (...values) => {
    let fields = values[0];
    if (names !== null) {
      fields = { __proto__: null };
      for (let index = 0; index < names.length; index += 1) {
        if (values[index] !== undefined) fields[names[index]] = values[index];
      }
    }
    const eff = invokeDaemonEffect(call, kind, fields);
    if (result === "optional") {
      return Effect.map(eff, (raw) => (raw.found ? Option.some(raw.value) : Option.none()));
    }
    if (result === "value") return eff;
    return Effect.asVoid(eff);
  };
};

const makeServiceContext = (ruleId, effects, call) => {
  const byService = new Map();
  for (const entry of effects) {
    const tag = SERVICES[entry.service];
    if (tag === undefined) continue;
    let impl = byService.get(tag);
    if (impl === undefined) {
      impl = { __proto__: null };
      byService.set(tag, impl);
    }
    impl[entry.member] = makeMethod(call, entry);
  }

  let ctx = Context.empty();
  ctx = Context.add(ctx, Logger.CurrentLoggers, new Set([makeLogger(ruleId)]));
  ctx = Context.add(ctx, References.MinimumLogLevel, "Debug");
  for (const [tag, impl] of byService) {
    ctx = Context.add(ctx, tag, Object.freeze(impl));
  }
  return ctx;
};

// -------------------------------------------------------------------- runner

bridge.setRunner((handle, payload, meta, ruleId, effects, call) => {
  const program = handle(payload, meta);
  if (!Effect.isEffect(program)) {
    return Promise.reject(new TypeError(`rule "${meta.ruleId}" handle() must return an Effect`));
  }
  const serviceContext = makeServiceContext(ruleId, effects, call);
  return Effect.runPromiseExit(Effect.provide(program, serviceContext)).then((exit) => {
    if (Exit.isFailure(exit)) {
      const failure = Cause.squash(exit.cause);
      if (failure instanceof Error) throw failure;
      throw new Error(Cause.pretty(exit.cause));
    }
  });
});

export const rule = bridge.rule;
