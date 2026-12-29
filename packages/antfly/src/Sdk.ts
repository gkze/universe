/**
 * Build a standalone Antfly client. Only the pinned contract can reach the
 * publish step. Mutation controls exercise assembly in private workspaces.
 */
import { Effect, FileSystem, Path } from "effect";
import { contentsId, inspect, mountModes } from "#SdkModes";
import { pinnedSpec, requireSdk } from "#SdkInputs";
import { assemble } from "#SdkBuild";
import { buildGenerator } from "@universe/openapi-blood/Generator";

export type Options = {
  readonly workspace: string;
  readonly spec: string;
};

export const prepareSdk = Effect.fn("antfly.prepare")(function* (options: Options) {
  const fs = yield* FileSystem.FileSystem;
  const workspace = yield* fs.realPath(options.workspace);
  const source = yield* pinnedSpec(workspace, options.spec);
  const generator = yield* buildGenerator({ workspace });
  const inputs = {
    workspace,
    generator,
    runtime: `${workspace}/packages`,
  };
  return { inputs, source };
});

const copySdk = Effect.fn("antfly.copySdk")(function* (root: string, output: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* mountModes(root, true);
  const expected = contentsId(yield* inspect(root));
  yield* fs.makeDirectory(output);
  yield* fs.copy(root, output);
  yield* mountModes(output, true);
  const contents = contentsId(yield* inspect(output));
  yield* requireSdk(contents === expected, "SDK copy differs from verified inputs");
  return contents;
});

export const publishSdk = Effect.fn("antfly.publish")(function* (
  { inputs, source }: Effect.Success<ReturnType<typeof prepareSdk>>,
  output: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* requireSdk(
    path.isAbsolute(output) && !(yield* fs.exists(output)),
    "Expected a fresh absolute SDK destination",
  );
  const stage = yield* assemble(inputs, source);
  const contents = yield* copySdk(stage.root, output);
  return {
    version: source.version,
    output,
    contents,
    provenance: stage.provenance,
  };
});

export const buildSdk = Effect.fn("antfly.sdk")(function* (
  options: Options & { readonly output: string },
) {
  return yield* publishSdk(yield* prepareSdk(options), options.output);
}, Effect.scoped);
