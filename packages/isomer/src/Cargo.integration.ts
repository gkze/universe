/**
 * Measure Cargo's own unit of reuse for Isomer qualification. Each edit
 * must produce the expected artifact events and match an independent clean
 * build. This establishes a native baseline for the bootstrap driver.
 */
import * as Testing from "effected/bun/testing";
import { ConfigProvider, Effect, Schema } from "effect";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { cargoEnvironment } from "#Build";
import { expect } from "bun:test";

const settings = (env: Readonly<Record<string, string>>) =>
  cargoEnvironment(ConfigProvider.fromEnv({ env, preserveEmptyStrings: true }));

const linker = process.platform === "darwin" ? " -Clink-arg=-Wl,-S" : "";
const expected = (root: string) => ({
  CARGO_BUILD_RUSTFLAGS: `--remap-path-prefix=${root}/registry/src=/cargo/registry/src --remap-path-prefix=${root}/git/checkouts=/cargo/git/checkouts${linker}`,
});

Testing.effect("Cargo defaults remap only dependency paths without overriding caller flags", () =>
  Effect.gen(function* () {
    const home = { HOME: "/state/build" };
    const custom = { ...home, CARGO_HOME: "/state/cargo/" };
    expect(yield* settings(home)).toMatchObject(expected("/state/build/.cargo"));
    expect(yield* settings(custom)).toMatchObject(expected("/state/cargo"));
    for (const env of [
      {},
      { HOME: "" },
      { ...home, CARGO_HOME: "relative" },
      { ...home, CARGO_HOME: "" },
      { ...home, CARGO_HOME: "/path with space" },
      { ...home, CARGO_HOME: "/path\u001F-C" },
      { ...home, CARGO_BUILD_RUSTFLAGS: "-C opt-level=1" },
      { ...home, CARGO_BUILD_RUSTFLAGS: "" },
    ]) {
      expect(yield* settings(env)).not.toHaveProperty("CARGO_BUILD_RUSTFLAGS");
    }
  }),
);

const units = ["answer", "echo", "leaf", "sibling"] as const;
type Unit = (typeof units)[number];
const artifact = Schema.Struct({
  reason: Schema.Literal("compiler-artifact"),
  target: Schema.Struct({ name: Schema.Literals(units) }),
  fresh: Schema.Boolean,
});
const finished = Schema.Struct({
  reason: Schema.Literal("build-finished"),
  success: Schema.Literal(true),
});
const decode = Schema.decodeEffect(Schema.fromJsonString(Schema.Union([artifact, finished])));

const manifest = (name: string) => `[package]
name = "${name}"
version = "0.1.0"
edition = "2024"
`;
const leaf = "pub const VALUE: u32 = 40;";
const answer = "src/bin/answer.rs";
const input = "leaf/src/lib.rs";
const files = {
  "Cargo.toml": `${manifest("client")}
[workspace]
members = ["leaf", "sibling"]
[dependencies]
leaf = { path = "leaf" }
`,
  [answer]: 'fn main() { println!("{}", leaf::VALUE + 2); }',
  "src/bin/echo.rs": 'fn main() { println!("{}", leaf::VALUE); }',
  "leaf/Cargo.toml": manifest("leaf"),
  [input]: leaf,
  "sibling/Cargo.toml": manifest("sibling"),
  "sibling/src/main.rs": 'fn main() { println!("independent"); }',
};

const fixture = Effect.gen(function* () {
  // Resolve the repository's mise-selected toolchain before changing cwd.
  const root = yield* Run.text(ChildProcess.make("rustc", ["--print", "sysroot"]));
  const cwd = yield* Testing.temporaryDirectory;
  const write = (name: string, source: string) => Testing.writeFile(`${cwd}/${name}`, source);
  yield* Effect.forEach(Object.entries(files), ([name, source]) => write(name, source));
  const home = `${cwd}/cargo`;
  const cargo = (
    target: string,
    args: readonly string[],
    env: Readonly<Record<string, string>> = {},
  ) =>
    Run.text(
      ChildProcess.make(`${root}/bin/cargo`, args, {
        cwd,
        env: {
          CARGO_HOME: home,
          RUSTFLAGS: undefined,
          CARGO_ENCODED_RUSTFLAGS: undefined,
          CARGO_TARGET_DIR: target,
          CARGO_BUILD_BUILD_DIR: target,
          RUSTC: `${root}/bin/rustc`,
          RUSTC_WRAPPER: "",
          RUSTC_WORKSPACE_WRAPPER: "",
          SOURCE_DATE_EPOCH: "0",
          ...env,
        },
        extendEnv: true,
        stdin: "ignore",
      }),
    );
  const warm = `${cwd}/warm`;
  yield* cargo(warm, ["generate-lockfile", "--offline"]);
  return { cargo, home, warm, write };
});

// Consumer evidence is independent of the defaults shared with BuildReference.
// Ask rustc which paths reached the binary, including a caller-selected map.
const locations = `fn main() {
    println!("{}", include!(concat!(env!("CARGO_HOME"), "/registry/src/site.rs")));
    println!("{}", include!(concat!(env!("CARGO_HOME"), "/git/checkouts/site.rs")));
}`;

Testing.effect("the compiled consumer observes the selected dependency paths", () =>
  Effect.gen(function* () {
    const { cargo, home, warm, write } = yield* fixture;
    yield* write(answer, locations);
    yield* write("cargo/registry/src/site.rs", "file!()");
    yield* write("cargo/git/checkouts/site.rs", "file!()");
    const run = ["run", "--quiet", "--frozen", "--release", "--bin", "answer"];
    const options = yield* settings({ CARGO_HOME: home });
    expect(yield* cargo(warm, run, options)).toBe(
      "/cargo/registry/src/site.rs\n/cargo/git/checkouts/site.rs",
    );
    const caller = { CARGO_BUILD_RUSTFLAGS: `--remap-path-prefix=${home}=/caller` };
    const selected = yield* settings({ CARGO_HOME: home, ...caller });
    expect(yield* cargo(warm, run, { ...caller, ...selected })).toBe(
      "/caller/registry/src/site.rs\n/caller/git/checkouts/site.rs",
    );
  }),
);

const build = Effect.fn(function* (
  { cargo }: Effect.Success<typeof fixture>,
  target: string,
  rebuilt: readonly Unit[],
) {
  const output = yield* cargo(target, [
    "build",
    "--frozen",
    "--workspace",
    "--release",
    "--message-format=json-render-diagnostics",
  ]);
  const records = yield* Effect.forEach(output.split(/\r?\n/u), (line) => decode(line));
  const artifacts = records.filter((record) => record.reason === "compiler-artifact");
  expect(records).toEqual([...artifacts, { reason: "build-finished", success: true }]);
  expect(artifacts.map((item) => item.target.name).toSorted()).toEqual([...units]);
  const dirty = artifacts.filter((item) => !item.fresh);
  expect(dirty.map((item) => item.target.name).toSorted()).toEqual([...rebuilt]);
});

const check = Effect.fn(function* (
  workspace: Effect.Success<typeof fixture>,
  rebuilt: readonly Unit[],
  result: string,
) {
  const clean = yield* Testing.temporaryDirectory;
  yield* build(workspace, workspace.warm, rebuilt);
  yield* build(workspace, clean, units);
  for (const name of units) {
    const product = name === "leaf" ? "libleaf.rlib" : name;
    yield* Run.text(
      ChildProcess.make("cmp", [
        `${workspace.warm}/release/${product}`,
        `${clean}/release/${product}`,
      ]),
    );
  }
  expect(yield* Run.text(ChildProcess.make(`${workspace.warm}/release/answer`))).toBe(result);
});

const consumers = ["answer", "echo", "leaf"] as const;
const edits = [
  ["README.md", "Untracked by the compiler.", [], "42"],
  [answer, 'fn main() { println!("{}", leaf::VALUE + 3); }', ["answer"], "43"],
  [input, "pub const VALUE: u64 = 41;", consumers, "44"],
  [input, leaf, consumers, "43"],
] as const;

Testing.effect("Cargo rebuilds one binary or the affected dependency closure", () =>
  Effect.gen(function* () {
    const workspace = yield* fixture;
    yield* check(workspace, units, "42");
    yield* check(workspace, [], "42");
    for (const [name, source, rebuilt, result] of edits) {
      yield* workspace.write(name, source);
      yield* check(workspace, rebuilt, result);
    }
    yield* workspace.cargo(workspace.warm, ["clean", "--frozen", "--release", "-p", "sibling"]);
    yield* check(workspace, ["sibling"], "43");
  }),
);
