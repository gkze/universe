/**
 * Probe and invoke the same toolchain with a closed environment. Cargo
 * owns the pinned registry and Git inputs. Only qualification starts with
 * an empty target directory.
 */
import { BuildError, compilation } from "#Cargo";
import { Config, Effect, FileSystem, Option, Schema } from "effect";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { bundle } from "#Bundle";
import { digest } from "#NativeBuild";
import { generated } from "#Inputs";

const run = Effect.fn("oxlint.run")(function* (
  cwd: string,
  env: Readonly<Record<string, string>>,
  [command, ...args]: readonly [string, ...string[]],
) {
  const result = yield* Run.collect(
    ChildProcess.make(command, args, { cwd, env, extendEnv: false, stdin: "ignore" }),
    { timeout: "45 minutes" },
  );
  if (!result.succeeded) {
    return yield* new BuildError({
      message: `${command} failed\n${result.stdout}\n${result.stderr}`,
    });
  }
  return result;
});
export const settings = [
  "HOME",
  "TMPDIR",
  "PATH",
  "CARGO_HOME",
  "CARGO_TARGET_DIR",
  "CARGO_BUILD_BUILD_DIR",
  "RUSTUP_HOME",
  "RUSTUP_TOOLCHAIN",
  "CARGO_BUILD_JOBS",
  "CARGO_NET_OFFLINE",
  "RUSTFLAGS",
  "MACOSX_DEPLOYMENT_TARGET",
  "DEVELOPER_DIR",
  "SDKROOT",
];
const variables = Effect.gen(function* () {
  const extras = yield* Effect.forEach(settings, (key) =>
    Config.option(Config.String(key)).pipe(
      Effect.map((item) => (Option.isSome(item) ? [[key, item.value] as const] : [])),
    ),
  );
  return Object.fromEntries(extras.flat());
});
const flags = ["build", "--platform", "--release", "--esm", "--no-const-enum"];
const args = (out: string, target?: string) => [
  ...flags,
  "--output-dir",
  out,
  "--js",
  generated[0],
  "--dts",
  generated[1],
  ...(target === undefined ? [] : ["--target-dir", target]),
  "--",
  "--locked",
  "--message-format=json-render-diagnostics",
];
const observed = Schema.NonEmptyArray(Schema.JsonObject);
const report = Schema.fromJsonString(Schema.Tuple([observed, Schema.Tuple([]), observed]));
const probe = Effect.fn("oxlint.probe")(function* (
  cwd: string,
  env: Readonly<Record<string, string>>,
  extension: "ts" | "js",
) {
  const result = yield* run(cwd, env, [
    process.execPath,
    "--no-install",
    `./src/Probe.${extension}`,
  ]);
  const observations = yield* Schema.decodeEffect(report)(result.stdout);
  return digest(JSON.stringify(observations));
});

const diagnostics = Effect.fn("oxlint.diagnostics")(function* (
  cwd: string,
  env: Readonly<Record<string, string>>,
) {
  const result = yield* run(cwd, env, [process.execPath, "test", "./src/index.test.ts"]);
  const log = `${result.stdout}\n${result.stderr}`;
  const passed = /^\s*[1-9]\d* pass\s*$/mu.test(log);
  if (!passed || !/^\s*0 fail\s*$/mu.test(log) || /^\s*[1-9]\d* (?:skip|todo|error)/mu.test(log)) {
    return yield* new BuildError({ message: "Incomplete native diagnostic tests" });
  }
  return yield* probe(cwd, env, "ts");
});

export const host = Effect.fn("oxlint.host")(function* (cwd: string) {
  const env = yield* variables;
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.realPath(cwd);
  const compile = Effect.fn("oxlint.compile")(function* (out: string, target?: string) {
    const buildEnv =
      target === undefined
        ? env
        : {
            ...env,
            CARGO_TARGET_DIR: target,
            CARGO_BUILD_BUILD_DIR: target,
          };
    const result = yield* run(cwd, buildEnv, ["napi", ...args(out, target)]);
    const clean = target === undefined ? undefined : yield* fs.realPath(target);
    const cargo = yield* compilation(root, result.stdout, clean);
    yield* run(cwd, env, ["oxfmt", ...generated.map((name) => `${out}/${name}`)]);
    return cargo;
  });
  return {
    compile,
    bundle,
    test: (directory: string) => diagnostics(directory, env),
    probe: (directory: string) => probe(directory, env, "js"),
  };
});
export type Host = Effect.Success<ReturnType<typeof host>>;
