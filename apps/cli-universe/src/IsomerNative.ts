/**
 * Declare the native step in the disposable Oxlint consumer. Isomer owns
 * observation and prediction. The recipe remains the only build authority.
 */
import { ConfigProvider, Effect } from "effect";
import {
  configs,
  generated,
  manifests,
  project,
  settings,
  signature,
  wrappers,
} from "@universe/oxlint-effect/BuildFixture";
import { observeFiles, predict } from "@universe/isomer/Observation";
import type { Checkpoint } from "@universe/isomer/Observation";
import type { fixture } from "@universe/oxlint-effect/BuildFixture";

type Workspace = Pick<Effect.Success<typeof fixture>, "src" | "root" | "environment">;
const binary = "oxlint-effect.darwin-arm64.node";
const outputs = [...generated, binary];

export const nativeStep = Effect.fn(function* (
  { src, root, environment }: Workspace,
  prior?: Checkpoint,
) {
  const operation = {
    recipe: "oxlint-effect/napi-release/darwin-arm64/v1",
    root,
    required: [...manifests, `${project}/package.json`],
    optional: configs,
    directory: src,
    exclude: [...wrappers, ...outputs],
    environment: settings,
    tools: ["cargo", "rustc", "node", "napi", "oxfmt"],
    outputs,
  };
  const isolated = ConfigProvider.layerAdd(ConfigProvider.fromUnknown(environment), {
    asPrimary: true,
  });
  return yield* predict(operation, prior).pipe(Effect.provide(isolated));
});

export const wrapperKey = Effect.fn(function* (src: string) {
  return (yield* observeFiles(src, wrappers)).output;
});

export const product = Effect.fn(function* (src: string) {
  const { files, output } = yield* observeFiles(src, outputs);
  const bindings = Object.entries(files).filter(([name]) => name !== binary);
  return {
    names: outputs,
    output,
    binary: files[binary],
    interfaces: signature(Object.fromEntries(bindings)),
  };
});
