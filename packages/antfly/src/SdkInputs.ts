/**
 * The existing live contract owns the pin. Freeze those bytes before
 * invoking either the generator or the independent contract suite.
 */
import { Data, Effect, FileSystem, Schema } from "effect";
import { digest, environment } from "@universe/openapi-blood/Native";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";

export const sdkName = "antflysdk";

export class SdkError extends Data.TaggedError("SdkError")<{
  readonly message: string;
}> {}

export const requireSdk = (condition: boolean, message: string): Effect.Effect<void, SdkError> =>
  condition ? Effect.void : Effect.fail(new SdkError({ message }));

const header =
  /^\/\/ (?<url>https:\/\/raw\.githubusercontent\.com\/antflydb\/antfly\/v(?<version>[^/\s]+)\/openapi\.yaml)\r?\npriv const SPEC_SHA256: str = "(?<sha>[a-f0-9]{64})"$/mu;
const decodePin = Schema.decodeUnknownEffect(
  Schema.Struct({
    url: Schema.NonEmptyString,
    version: Schema.NonEmptyString,
    sha: Schema.NonEmptyString,
  }),
);

export const pinnedSpec = Effect.fn("antfly.pinnedSpec")(function* (root: string, spec: string) {
  const fs = yield* FileSystem.FileSystem;
  const test = yield* fs.readFileString(`${root}/packages/antfly/src/generated_tests.blood`);
  const { url, version, sha } = yield* decodePin(header.exec(test)?.groups);
  const bytes = yield* fs.readFile(spec);
  yield* requireSdk(digest(bytes) === `sha256:${sha}`, `Expected SHA-256 ${sha} from ${url}`);
  return { bytes, url, version };
});

export type Inputs = {
  readonly workspace: string;
  readonly generator: { readonly path: string; readonly identity: string };
  readonly runtime: string;
};

export const runSdk = Effect.fn("antfly.run")(function* (
  cwd: string,
  args: readonly string[],
  {
    executable = "blood",
    extra = {},
  }: { readonly executable?: string; readonly extra?: Readonly<Record<string, string>> } = {},
) {
  const env = { ...(yield* environment), BLOOD_NO_VERDICT_CACHE: "1", ...extra };
  const result = yield* Run.collect(
    ChildProcess.make(executable, args, { cwd, env, extendEnv: false, stdin: "ignore" }),
  );
  const log = `${result.stdout}\n${result.stderr}`;
  yield* requireSdk(result.succeeded, `${executable} ${args.join(" ")} failed\n${log}`);
  return log;
});
