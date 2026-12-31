/**
 * Admit only the fixed, inert constructors exposed to Interpret. Validate
 * their operands without loading generated modules on a clean checkout.
 */
import { Effect, Predicate, Schema } from "effect";
import { Files, invoke } from "#Goals";
import { Declaration } from "#Declaration";
import type { Environment } from "#Declaration";
import { bootstrap } from "#Bootstrap";

export const providers: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "@universe/isomer": Object.freeze(["Files", "invoke"]),
  "@universe/isomer/Bootstrap": Object.freeze(["bootstrap"]),
});

const unsupported = "Unsupported declaration or missing binding";
// Keep the restricted vocabulary available even before generation. Check
// its target names against the generated platform type at compile time.
const targets = { MacOSARM64: true, LinuxARM64: true, LinuxX86_64: true } satisfies Record<
  Environment["target"],
  true
>;
const artifact = <Kind extends "Tool" | "Directory">(kind: Kind) =>
  Schema.declare(
    (value): value is Declaration<Kind> => value instanceof Declaration && value.kind === kind,
  );
const command = Schema.Struct({
  tool: artifact("Tool"),
  inputs: artifact("Directory"),
  arguments: Schema.Array(Schema.String),
  result: Schema.Literals(["Executable", "Directory"]),
  targets: Schema.Array(
    Schema.declare(
      (value): value is Environment["target"] =>
        typeof value === "string" && Object.hasOwn(targets, value),
    ),
  ),
});
const entry = (value: unknown): value is Declaration<"File" | "Directory" | "Executable"> =>
  value instanceof Declaration &&
  (value.kind === "File" || value.kind === "Directory" || value.kind === "Executable");

const entries = (
  value: unknown,
): value is Record<string, Declaration<"File" | "Directory" | "Executable">> =>
  Predicate.isObject(value) &&
  !Array.isArray(value) &&
  !(value instanceof Declaration) &&
  Object.values(value).every((item) => entry(item));

type Constructor = (value: unknown) => Effect.Effect<unknown, string>;
const stringInput =
  (make: (value: string) => unknown): Constructor =>
  (value) =>
    typeof value === "string" ? Effect.succeed(make(value)) : Effect.fail(unsupported);

export const constructors: Readonly<Record<string, Constructor>> = Object.freeze({
  "Files.text": stringInput(Files.text),
  "Files.source": stringInput(Files.source),
  "Files.workspace": stringInput(Files.workspace),
  "Files.requiredTool": stringInput(Files.requiredTool),
  "Files.tree": (value: unknown) =>
    entries(value) ? Effect.succeed(Files.tree(value)) : Effect.fail(unsupported),
  "Object.freeze": (value: unknown) =>
    Predicate.isObject(value) ? Effect.succeed(Object.freeze(value)) : Effect.fail(unsupported),
  bootstrap: (value: unknown) =>
    value === "build" || value === "bindings"
      ? Effect.succeed(bootstrap(value))
      : Effect.fail(unsupported),
  invoke: (value: unknown) =>
    Schema.decodeUnknownEffect(command, { onExcessProperty: "error" })(value).pipe(
      Effect.mapError(() => unsupported),
      Effect.map((spec) => invoke(spec)),
    ),
});

// A helper may reuse a wide record or argument list many times. Charge
// expanding before decoding arrays or constructing more edges.
export const construct = (
  charge: (size: number) => boolean,
  name: string,
  value: unknown,
): Effect.Effect<unknown, string> => {
  const cost = Predicate.isObject(value)
    ? Object.values(value).reduce<number>(
        (sum, item) => sum + 1 + (Array.isArray(item) ? item.length : 0),
        1,
      )
    : 1;
  if (!charge(cost)) {
    return Effect.fail("Declaration expansion budget exceeded");
  }
  const make = Object.hasOwn(constructors, name) ? constructors[name] : undefined;
  return make === undefined ? Effect.fail(unsupported) : make(value);
};
