/**
 * Compare standalone generator modes with workspace output.
 */
import { Effect, FileSystem } from "effect";
import { requireSdk, runSdk, sdkName } from "#SdkInputs";
import { digest } from "@universe/openapi-blood/Native";

export const reference = Effect.fn("antfly.reference")(function* (
  generator: string,
  spec: Uint8Array,
  root: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const temp = yield* fs.makeTempDirectoryScoped({ prefix: "antfly-reference-" });
  yield* fs.writeFile(`${temp}/source.yaml`, spec);
  const client = `${root}/sdk/src/client.blood`;
  yield* runSdk(temp, ["source.yaml", sdkName, client, "--check"], { executable: generator });
  yield* runSdk(temp, ["source.yaml", sdkName, "inventory.json", "--inventory"], {
    executable: generator,
  });
  const inventory = digest(yield* fs.readFile(`${temp}/inventory.json`));
  const observed = digest(yield* fs.readFile(`${root}/inventory.json`));
  yield* requireSdk(
    inventory === observed,
    "Packaged operation inventory differs from direct generation",
  );
  return { inventory, client: digest(yield* fs.readFile(client)) };
}, Effect.scoped);
