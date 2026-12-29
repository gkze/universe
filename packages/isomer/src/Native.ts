import { Context, Function, Layer, Schema } from "effect";
import { FFIType, dlopen } from "bun:ffi";
import {
  contract,
  disjoint,
  library,
  scalarSchema,
  slice,
  viewSchema,
} from "@universe/blood-effect/Runtime";
import type { Effect } from "effect";
import type { Invoke } from "@universe/blood-effect/Runtime";

export const Schemas = {
  isomer_evaluate: contract(
    Schema.Struct({
      payload: viewSchema(Uint8Array),
      root: viewSchema(Uint8Array),
      engine: viewSchema(Uint8Array),
      output: viewSchema(Uint8Array),
    }).check(
      Schema.makeFilter(
        (args) =>
          disjoint(args.payload, args.output) &&
          disjoint(args.root, args.output) &&
          disjoint(args.engine, args.output),
      ),
    ),
    scalarSchema(Uint32Array),
  ),
  isomer_frame_limit: contract(Schema.Void, scalarSchema(Uint32Array)),
  isomer_plan: contract(
    Schema.Struct({
      payload: viewSchema(Uint8Array),
      output: viewSchema(Uint8Array),
    }).check(Schema.makeFilter((args) => disjoint(args.payload, args.output))),
    scalarSchema(Uint32Array),
  ),
  isomer_project: contract(
    Schema.Struct({
      payload: viewSchema(Uint8Array),
      root: viewSchema(Uint8Array),
      program: viewSchema(Uint8Array),
      output: viewSchema(Uint8Array),
    }).check(
      Schema.makeFilter(
        (args) =>
          disjoint(args.payload, args.output) &&
          disjoint(args.root, args.output) &&
          disjoint(args.program, args.output),
      ),
    ),
    scalarSchema(Uint32Array),
  ),
};
const descriptors = {
  blood_thread_enter: {
    args: [],
    returns: FFIType.int32_t,
  },
  blood_thread_leave: {
    args: [],
    returns: FFIType.void,
  },
  blood_last_trap_code: {
    args: [],
    returns: FFIType.int32_t,
  },
  isomer_evaluate: {
    args: [
      FFIType.ptr,
      FFIType.uint64_t,
      FFIType.ptr,
      FFIType.uint64_t,
      FFIType.ptr,
      FFIType.uint64_t,
      FFIType.ptr,
      FFIType.uint64_t,
    ],
    returns: FFIType.uint32_t,
  },
  isomer_frame_limit: {
    args: [],
    returns: FFIType.uint32_t,
  },
  isomer_plan: {
    args: [FFIType.ptr, FFIType.uint64_t, FFIType.ptr, FFIType.uint64_t],
    returns: FFIType.uint32_t,
  },
  isomer_project: {
    args: [
      FFIType.ptr,
      FFIType.uint64_t,
      FFIType.ptr,
      FFIType.uint64_t,
      FFIType.ptr,
      FFIType.uint64_t,
      FFIType.ptr,
      FFIType.uint64_t,
    ],
    returns: FFIType.uint32_t,
  },
} as const;
const load = () =>
  dlopen(new URL("../.build/current/isomer.dylib", import.meta.url), descriptors).symbols;
type Symbols = ReturnType<typeof load>;
const bind_isomer_evaluate =
  (symbols: Symbols, invoke: Invoke) => (input: typeof Schemas.isomer_evaluate.input.Type) =>
    invoke("isomer_evaluate", {
      contract: Schemas.isomer_evaluate,
      read: () => ({
        payload: input.payload,
        root: input.root,
        engine: input.engine,
        output: input.output,
      }),
      run: (args) =>
        symbols.isomer_evaluate(
          ...slice(args.payload),
          ...slice(args.root),
          ...slice(args.engine),
          ...slice(args.output),
        ),
    });
const bind_isomer_frame_limit = (symbols: Symbols, invoke: Invoke) => () =>
  invoke("isomer_frame_limit", {
    contract: Schemas.isomer_frame_limit,
    read: Function.constUndefined,
    run: () => symbols.isomer_frame_limit(),
  });
const bind_isomer_plan =
  (symbols: Symbols, invoke: Invoke) => (input: typeof Schemas.isomer_plan.input.Type) =>
    invoke("isomer_plan", {
      contract: Schemas.isomer_plan,
      read: () => ({
        payload: input.payload,
        output: input.output,
      }),
      run: (args) => symbols.isomer_plan(...slice(args.payload), ...slice(args.output)),
    });
const bind_isomer_project =
  (symbols: Symbols, invoke: Invoke) => (input: typeof Schemas.isomer_project.input.Type) =>
    invoke("isomer_project", {
      contract: Schemas.isomer_project,
      read: () => ({
        payload: input.payload,
        root: input.root,
        program: input.program,
        output: input.output,
      }),
      run: (args) =>
        symbols.isomer_project(
          ...slice(args.payload),
          ...slice(args.root),
          ...slice(args.program),
          ...slice(args.output),
        ),
    });
const make = library(load, (symbols, invoke) => ({
  isomer_evaluate: bind_isomer_evaluate(symbols, invoke),
  isomer_frame_limit: bind_isomer_frame_limit(symbols, invoke),
  isomer_plan: bind_isomer_plan(symbols, invoke),
  isomer_project: bind_isomer_project(symbols, invoke),
}));
export class Native extends Context.Service<Native, Effect.Success<typeof make>>()(
  import.meta.url,
) {}
export const NativeLive = Layer.effect(Native, make);
