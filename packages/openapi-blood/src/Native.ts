import { Config, Data, Effect, Option, Schema } from "effect";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";

export const digest = (data: string | Uint8Array): string =>
  `sha256:${new Bun.CryptoHasher("sha256").update(data).digest("hex")}`;

export class InvalidGraph extends Data.TaggedError("InvalidGraph")<{ readonly message: string }> {}

export const filePath = Schema.NonEmptyString.check(
  Schema.makeFilter(
    (file) =>
      !file.includes("\0") &&
      file.split("/").every((part) => part !== "" && part !== "." && part !== ".."),
  ),
).pipe(Schema.brand("WorkspacePath"));

export const sorted = (values: Iterable<string>): string[] => [...new Set(values)].toSorted();

const keys = [
  "HOME",
  "TMPDIR",
  "PATH",
  "BLOOD_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
  "XDG_CONFIG_HOME",
];
export const environment = Effect.gen(function* () {
  const values = yield* Effect.forEach(keys, (key) =>
    Config.option(Config.String(key)).pipe(
      Effect.map((value) => (Option.isSome(value) ? [[key, value.value] as const] : [])),
    ),
  );
  return Object.fromEntries(values.flat());
});

export const tool = Effect.fn("generator.tool")(function* () {
  const env = yield* environment;
  const run = (cwd: string, args: readonly string[]) =>
    Run.text(ChildProcess.make("blood", args, { cwd, env, extendEnv: false, stdin: "ignore" }), {
      trim: false,
    });
  return { env, run };
});
