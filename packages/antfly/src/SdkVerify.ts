/**
 * The live contract exercises the generator independently. The isolated
 * downstream package consumes the exact checkout produced by the target.
 */
import { Effect, FileSystem } from "effect";
import { prepareSdk, publishSdk } from "#Sdk";
import { requireSdk, runSdk, sdkName } from "#SdkInputs";
import type { Options } from "#Sdk";
import { digest } from "@universe/openapi-blood/Native";
import { mutations } from "#SdkMutations";
import { reference } from "#SdkReference";

// The generated SDK depends on the HTTP runtime. The consumer only decodes a local value.
const capabilities = "[.Clock, .Fs, .Net, .Process, .Random, .Scheduler]";
const declaration = `Package {
    name: "consumer"
    version: "0.1.0"
    src: "src"
    caps: ${capabilities}
    deps: [Dep { name: "${sdkName}", caps: ${capabilities} }]
}
`;
const example = `namespace consumer

test "a downstream package decodes an Antfly response" {
    let pending = r#"{"error":"index_capability_upgrade_pending","message":"pending","retryable":true}"#
    let value = std.json.decode<${sdkName}.RestoreResponse503>(pending)?
    assert std.json.encode(value).contains("index_capability_upgrade_pending")
}
`;

const singleTest = Effect.fn("antfly.singleTest")(function* (
  root: string,
  args: readonly string[],
  extra: Readonly<Record<string, string>> = {},
) {
  const log = yield* runSdk(root, ["test", ...args, "--show-output"], { extra });
  yield* requireSdk(log.includes("passed=1 "), `Missing expected ${args[0]} test result\n${log}`);
  return { passed: 1, logDigest: digest(log) };
});

const addConsumer = Effect.fn("antfly.addConsumer")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const file = `${root}/workspace.blood`;
  const manifest = yield* fs.readFileString(file);
  yield* fs.makeDirectory(`${root}/consumer/src`, { recursive: true });
  yield* fs.writeFileString(`${root}/consumer/package.blood`, declaration);
  yield* fs.writeFileString(`${root}/consumer/src/use_tests.blood`, example);
  yield* fs.writeFileString(file, manifest.replace("members: [", 'members: ["consumer", '));
});

export const consumer = Effect.fn("antfly.consumer")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* addConsumer(root);
  const locked = digest(yield* fs.readFile(`${root}/package.lock`));
  yield* runSdk(root, ["pkg", "lock", "--offline"]);
  yield* requireSdk(
    locked === digest(yield* fs.readFile(`${root}/package.lock`)),
    "Consumer changed SDK pins",
  );
  yield* runSdk(root, ["pkg", "fetch", "--offline", "--frozen"]);
  return yield* singleTest(root, ["consumer"]);
});

export const verifySdk = Effect.fn("antfly.verify")(function* (options: Options) {
  const fs = yield* FileSystem.FileSystem;
  const temp = yield* fs.makeTempDirectoryScoped({ prefix: "antfly-verify-" });
  const prepared = yield* prepareSdk(options);
  const { inputs, source } = prepared;
  const { output, ...sdk } = yield* publishSdk(prepared, `${temp}/product`);
  const comparison = yield* reference(inputs.generator.path, source.bytes, output);
  const exampleResult = yield* consumer(output);
  yield* fs.writeFile(`${temp}/contract.yaml`, source.bytes);
  const contract = yield* singleTest(
    inputs.workspace,
    ["antfly", "-k", "pinned OpenAPI client", "--timeout", "300"],
    {
      ANTFLY_OPENAPI_BIN: inputs.generator.path,
      ANTFLY_OPENAPI_SPEC: `${temp}/contract.yaml`,
    },
  );
  return {
    sdk,
    consumer: exampleResult,
    contract,
    comparison,
    mutations: yield* mutations(inputs),
  };
}, Effect.scoped);
