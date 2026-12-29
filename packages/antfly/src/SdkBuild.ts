/**
 * Publish the projected lock and its offline package mounts. Compilation
 * always runs in a disposable copy, so scratch never enters the SDK.
 */
import { Effect, FileSystem, Schema } from "effect";
import { closure, stageDependencies } from "@universe/openapi-blood/Closure";
import { contentsId, inspect, mountModes } from "#SdkModes";
import { requireSdk, runSdk, sdkName } from "#SdkInputs";
import type { Inputs } from "#SdkInputs";
import { digest } from "@universe/openapi-blood/Native";
import { generate } from "#SdkGenerate";

const inventorySchema = Schema.Struct({
  endpoints: Schema.NonEmptyArray(
    Schema.Struct({ operation_id: Schema.NonEmptyString, path: Schema.NonEmptyString }),
  ),
  precompiled: Schema.Array(Schema.String),
  runtime_validators: Schema.Array(Schema.String),
});
const inventory = Schema.decodeEffect(Schema.fromJsonString(inventorySchema));

const contract = Effect.fn("antfly.contract")(function* (root: string, bytes: Uint8Array) {
  const fs = yield* FileSystem.FileSystem;
  const sha = (yield* fs.readFileString(`${root}/spec.sha256`)).trim();
  yield* requireSdk(digest(bytes) === `sha256:${sha}`, "Generator provenance mismatch");
  const text = yield* fs.readFileString(`${root}/inventory.json`);
  const { endpoints, precompiled, runtime_validators: dynamic } = yield* inventory(text);
  const validators = precompiled.length + dynamic.length > 0;
  const schema = yield* fs.exists(`${root}/json-schema`);
  const pointer = yield* fs.exists(`${root}/json-pointer`);
  yield* requireSdk(schema === validators && pointer === validators, "Incorrect validator closure");
  return {
    specification: digest(bytes),
    inventory: digest(text),
    operations: endpoints.length,
    validators,
    endpoints,
  };
});

export const runtimePackages = Effect.fn("antfly.packages")(function* (
  workspace: string,
  validators: boolean,
) {
  const names = validators ? ["httpserialization", "jsonschema"] : ["httpserialization"];
  return yield* closure(workspace, names);
});

const resolve = Effect.fn("antfly.resolve")(function* (
  inputs: Inputs,
  root: string,
  validators: boolean,
) {
  const records = yield* runtimePackages(inputs.workspace, validators);
  const pins = yield* stageDependencies(inputs.workspace, root, records);
  yield* mountModes(root, false);
  return pins;
});

const check = Effect.fn("antfly.check")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const temp = yield* fs.makeTempDirectoryScoped({ prefix: "antfly-check-" });
  const cwd = `${temp}/source`;
  yield* fs.copy(root, cwd);
  yield* mountModes(cwd, true);
  yield* runSdk(cwd, ["pkg", "fetch", "--offline", "--frozen"]);
  // --frozen on check would suppress the first sync of this new database.
  yield* runSdk(cwd, ["check", sdkName]);
});

const metadata = new Set(["inventory.json", "spec.sha256"]);
export const assemble = Effect.fn("antfly.assemble")(function* (
  inputs: Inputs,
  source: { readonly bytes: Uint8Array; readonly url: string },
) {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* generate(inputs, source.bytes);
  const { endpoints, ...report } = yield* contract(root, source.bytes);
  const pins = yield* resolve(inputs, root, report.validators);
  const compilerInputs = contentsId(
    (yield* inspect(root)).filter(({ path }) => !metadata.has(path)),
  );
  yield* check(root);
  const provenance = {
    ...report,
    url: source.url,
    generator: inputs.generator.identity,
    compilerInputs,
    pins,
  };
  yield* fs.writeFileString(`${root}/provenance.json`, `${JSON.stringify(provenance)}\n`, {
    flag: "wx",
  });
  return {
    root,

    provenance,
    endpoints,
  };
});
