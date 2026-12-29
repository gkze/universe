/**
 * Generate from exactly the bytes approved by the contract test.
 */
import { Effect, FileSystem } from "effect";
import { runSdk, sdkName } from "#SdkInputs";
import type { Inputs } from "#SdkInputs";
import { mountModes } from "#SdkModes";

export const generate = Effect.fn("antfly.generate")(function* (inputs: Inputs, bytes: Uint8Array) {
  const fs = yield* FileSystem.FileSystem;
  const temp = yield* fs.makeTempDirectoryScoped({ prefix: "antfly-sdk-" });
  yield* fs.writeFile(`${temp}/contract.yaml`, bytes, { flag: "wx" });
  const root = `${temp}/generated`;
  const args = [
    "contract.yaml",
    sdkName,
    root,
    "--workspace",
    `${inputs.runtime}/http-serialization`,
  ];
  yield* runSdk(temp, args, { executable: inputs.generator.path });
  yield* mountModes(root, false);
  return root;
});
