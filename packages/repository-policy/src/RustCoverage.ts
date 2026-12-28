import { Effect, FileSystem } from "effect";
import { ChildProcess } from "effect/process";
import { EvidenceError } from "#Evidence";
import { Run } from "effected/commands/Run";

const meerkat = "packages/meerkat";
export const generatedInputs = [
  `${meerkat}/Sources/meerkat-runtime/js/effect.js`,
  `${meerkat}/Sources/meerkat-rules/effect.d.ts`,
  `${meerkat}/Sources/meerkat-rules/deno.d.ts`,
];
export const rustInputs = [
  "Cargo.lock",
  "Cargo.toml",
  "packages/*/Cargo.toml",
  ...["openpgp-card", "sequoia-secure-enclave", "zed-blood"].map(
    (name) => `packages/${name}/src/*.rs`,
  ),
  "packages/sequoia-secure-enclave/Package.swift",
  "packages/sequoia-secure-enclave/build.rs",
  "packages/sequoia-secure-enclave/src/*.swift",
  ...[
    "Cargo.toml",
    "Cargo.lock",
    ".cargo/config.toml",
    "Sources/meerkat-*/Cargo.toml",
    "Sources/meerkat-*/src/*.rs",
    "Sources/meerkat-lint/tests/*.rs",
    "Sources/meerkat-lint/policy/*",
    "Sources/meerkat-runtime/build.rs",
    "Sources/meerkat-runtime/src/*.json",
    "Sources/meerkat-runtime/js/*.js",
  ].map((file) => `${meerkat}/${file}`),
];

const workspaces = [
  {
    suite: "runtime-lint",
    cwd: meerkat,
    crates: ["meerkat-runtime", "meerkat-lint"],
    features: [],
  },
  {
    suite: "host-rust",
    cwd: ".",
    crates: ["enclave-ssh-agent", "sequoia-secure-enclave", "zed-blood"],
    features: ["--features", "sequoia-secure-enclave/tool"],
  },
] as const;

// Cargo reads .cargo/config.toml from the invocation directory. Keep coverage
// cleanup and instrumented dependencies out of the developer's build store.
export const rustLanes = workspaces.map(({ suite, cwd, crates, features }) => ({
  suite,
  tool: "cargo",
  args: ["+nightly", "llvm-cov", "--version"],
  config: `nightly llvm-cov --locked --branch ${[...crates, ...features].join(" ")} (includes inline tests)`,
  run: Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      const root = yield* fs.realPath(".");
      const output = `${directory}/coverage.info`;
      yield* Run.text(
        ChildProcess.make(
          "cargo",
          [
            "+nightly",
            "llvm-cov",
            "--locked",
            "--branch",
            "--lcov",
            "--output-path",
            output,
            "-j",
            "6",
            ...crates.flatMap((name) => ["-p", name]),
            ...features,
          ],
          {
            cwd,
            extendEnv: true,
            stdin: "ignore",
            env: {
              CARGO_TARGET_DIR: `${directory}/target`,
              CARGO_LLVM_COV_TARGET_DIR: `${directory}/coverage`,
              RUST_TEST_THREADS: "4",
            },
          },
        ),
        { timeout: "30 minutes" },
      );
      const raw = (yield* fs.readFileString(output)).replaceAll(`SF:${root}/`, "SF:");
      if (!raw.includes("BRDA:")) {
        return yield* new EvidenceError({ message: `Missing branches in ${suite}` });
      }
      return raw;
    }),
  ),
}));
