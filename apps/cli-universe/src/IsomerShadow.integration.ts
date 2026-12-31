/**
 * Make the decision before starting napi-rs. Cargo still builds every
 * sample. Compare its events and outputs against the previous verified
 * Isomer installation, then compare distinct products with clean builds.
 */
import * as Testing from "effected/bun/testing";
import { Cause, Config, ConfigProvider, Console, Effect, Exit } from "effect";
import { identify, measure } from "#IsomerTiming";
import { install, retain } from "#IsomerOxlint";
import { nativeStep, product, wrapperKey } from "#IsomerNative";
import { ChildProcessSpawner } from "effect/process";
import type { Checkpoint as Previous } from "@universe/isomer/Observation";
import { expect } from "bun:test";
import { fixture } from "@universe/oxlint-effect/BuildFixture";
import { predictor } from "@universe/isomer/Observation";

type Trial = Effect.Success<typeof fixture> & { readonly state: string };
type Checkpoint = Previous & {
  readonly wrapper: string;
  readonly diagnostics: string;
};

const prediction = Effect.fn(function* (trial: Trial, prior?: Checkpoint) {
  const decision = yield* nativeStep(trial, prior);
  const wrapper = yield* wrapperKey(trial.src);
  return { ...decision, wrapper, wrapperChanged: prior?.wrapper !== wrapper };
});

// Count only immediate child starts. The validated build-finished event
// witnesses a Cargo build inside napi-rs, including on a fully fresh hit.
const trusted = Effect.fn(function* (trial: Trial) {
  const live = yield* ChildProcessSpawner.ChildProcessSpawner;
  const starts: string[] = [];
  const measured = ChildProcessSpawner.make((command) =>
    live.spawn(command).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          if (command._tag === "StandardCommand") {
            starts.push(command.command === process.execPath ? "bun" : command.command);
          }
        }),
      ),
    ),
  );
  const result = yield* trial
    .run("build")
    .pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, measured));
  expect(starts.filter((tool) => tool === "napi")).toHaveLength(1);
  return { starts, ...result };
});

const checkPrediction = (
  decision: Effect.Success<ReturnType<typeof prediction>>,
  actual: Effect.Success<ReturnType<typeof trusted>>,
  prior?: Checkpoint,
) => {
  if (!decision.launch && prior !== undefined) {
    expect(actual.cargo).toEqual({ addonFresh: true, rebuilt: 0 });
    if (!decision.wrapperChanged) {
      expect(actual.diagnostics).toBe(prior.diagnostics);
    }
  }
};

const step = Effect.fn(function* (trial: Trial, label: string, prior?: Checkpoint) {
  const decision = yield* prediction(trial, prior);
  yield* Console.log(JSON.stringify({ before: label, ...decision }));
  const result = yield* trusted(trial);
  const saved = yield* retain(trial, result);
  const { diagnostics, binary, interfaces, cargo, starts } = result;
  yield* Console.log(
    JSON.stringify({
      predictor,
      after: label,
      starts,
      cargo,
      binary,
      interfaces,
      diagnostics,
      changed: saved.output !== prior?.output,
      reused: saved.reused,
    }),
  );
  expect(yield* prediction(trial)).toMatchObject({ key: decision.key, wrapper: decision.wrapper });
  checkPrediction(decision, result, prior);
  expect(decision.launch || saved.output === prior?.output).toBe(true);
  return { ...decision, ...saved, diagnostics, binary, interfaces };
});

const clean = Effect.fn(function* (
  trial: Trial,
  sample: Effect.Success<ReturnType<typeof step>>,
  changed: boolean,
) {
  const state = yield* trial.fs.realPath(yield* Testing.temporaryDirectory);
  const result = yield* trial.run({ materialize: (source) => install(state, source, changed) });
  const { binary, interfaces, diagnostics } = sample;
  expect(result.comparison).toMatchObject({
    binary,
    interfaces,
    diagnostics,
    cargo: { addonFresh: false },
  });
  expect(result.installedDiagnostics).toBe(diagnostics);
  yield* Console.log(JSON.stringify({ predictor, clean: result.comparison }));
});

const linked = Effect.fn(function* (trial: Trial, prior: Checkpoint) {
  const file = `${trial.src}/native.js`;
  const copy = `${trial.root}/saved.js`;
  yield* trial.fs.rename(file, copy);
  yield* trial.fs.symlink(copy, file);
  const repaired = yield* step(trial, "linked-loader", prior);
  expect(repaired.launch).toBe(true);
  expect(repaired.output).toBe(prior.output);
  return repaired;
});

const repairs = Effect.fn(function* (trial: Trial, prior: Checkpoint) {
  const regular = yield* linked(trial, prior);
  yield* trial.fs.writeFileString(`${trial.src}/native.js`, "damaged");
  const repaired = yield* step(trial, "damaged-loader", regular);
  expect(repaired.launch).toBe(true);
  expect(repaired.output).toBe(prior.output);
  yield* trial.fs.remove(`${trial.src}/native.d.ts`);
  const missing = yield* step(trial, "missing-declarations", repaired);
  expect(missing.launch).toBe(true);
  expect(missing.output).toBe(prior.output);
  return missing;
});

const substitute = Effect.fn(function* (trial: Trial, prior: Checkpoint, tool: string) {
  const before = yield* prediction(trial, prior);
  yield* trial.fs.remove(tool);
  yield* trial.fs.symlink("/usr/bin/false", tool);
  const replaced = yield* prediction(trial, { ...prior, key: before.key });
  expect(replaced.key).not.toBe(before.key);
  expect(replaced.launch).toBe(true);
  yield* Console.log(JSON.stringify({ before: "tool-substitution", ...replaced }));
  yield* Effect.flip(trial.run("build"));
  expect((yield* product(trial.src)).output).toBe(prior.output);
});

const faults = Effect.fn(function* (trial: Trial, prior: Checkpoint) {
  const bin = `${trial.root}/bin`;
  const path = yield* Config.String("PATH");
  yield* trial.fs.makeDirectory(bin);
  yield* trial.fs.symlink(yield* Effect.fromNullishOr(Bun.which("napi")), `${bin}/napi`);
  const overrides = ConfigProvider.fromUnknown({ PATH: `${bin}:${path}` });
  yield* substitute(trial, prior, `${bin}/napi`).pipe(
    Effect.provide(ConfigProvider.layerAdd(overrides, { asPrimary: true })),
  );
  const live = yield* ChildProcessSpawner.ChildProcessSpawner;
  const interrupt = ChildProcessSpawner.make((command) =>
    command._tag === "StandardCommand" && command.command === "oxfmt"
      ? Effect.interrupt
      : live.spawn(command),
  );
  const result = yield* Effect.exit(
    trial
      .run("build")
      .pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, interrupt)),
  );
  expect(Exit.isFailure(result) && Cause.hasInterrupts(result.cause)).toBe(true);
});

const controls = Effect.fn(function* (trial: Trial, prior: Checkpoint) {
  yield* faults(trial, prior);
  const warm = yield* step(trial, "unchanged", prior);
  yield* trial.fs.writeFileString(`${trial.root}/unrelated.ts`, "export {};");
  const unrelated = yield* step(trial, "unrelated", warm);
  yield* trial.editWrapper;
  const wrapper = yield* step(trial, "wrapper", unrelated);
  expect([warm.launch, unrelated.launch, wrapper.launch]).toEqual([false, false, false]);
  expect(wrapper.wrapperChanged).toBe(true);
  expect(wrapper.reused).toBe(true);
  return wrapper;
});

const alternateJobs = Config.String("CARGO_BUILD_JOBS").pipe(
  Config.withDefault(""),
  Config.map((value) =>
    ConfigProvider.fromUnknown({ CARGO_BUILD_JOBS: value === "1" ? "2" : "1" }),
  ),
);
const configuration = Effect.fn(function* (trial: Trial, prior: Checkpoint) {
  const config = `${trial.root}/.cargo`;
  yield* trial.fs.makeDirectory(config);
  yield* trial.fs.writeFileString(`${config}/config.toml`, "[term]\nverbose = false\n");
  const configured = yield* step(trial, "configuration", prior);

  const environment = yield* step(trial, "environment", configured).pipe(
    Effect.provide(
      ConfigProvider.layerAdd(yield* alternateJobs, {
        asPrimary: true,
      }),
    ),
  );
  yield* trial.fs.remove(config, { recursive: true });
  const restored = yield* step(trial, "configuration-revert", environment);
  expect([configured.launch, environment.launch, restored.launch]).toEqual([true, true, true]);
  expect(restored.output).toBe(prior.output);
  return restored;
});

const comment = Effect.fn(function* (trial: Trial, prior: Checkpoint) {
  const file = `${trial.src}/native.rs`;
  const source = yield* trial.fs.readFileString(file);
  yield* trial.fs.writeFileString(file, `${source}\n// Output-preserving change\n`);
  const sample = yield* step(trial, "comment", prior);
  expect(sample.launch).toBe(true);
  expect(sample.output).toBe(prior.output);
  yield* trial.fs.writeFileString(file, source);
  return sample;
});

const edit = Effect.fn(function* (trial: Trial, path: string, prior?: Checkpoint) {
  const file = `${trial.src}/native.rs`;
  const dependency = `${trial.src}/${path}`;
  const source = yield* trial.fs.readFileString(file);
  yield* trial.fs.writeFileString(dependency, '"invalid Oxlint config: {}"');
  const updated = source.replace('"invalid Oxlint config: {error}"', `include!("${path}"), error`);
  expect(updated).not.toBe(source);
  yield* trial.fs.writeFileString(file, updated);
  const included = yield* step(
    trial,
    prior === undefined ? "outside-initial" : "native-source",
    prior,
  );
  expect(included.launch).toBe(true);
  return { included, dependency, file, source };
});

const native = Effect.fn(function* (trial: Trial, prior: Checkpoint) {
  const { included, dependency, file, source } = yield* edit(
    trial,
    "message.rs",
    yield* comment(trial, prior),
  );
  yield* trial.fs.writeFileString(dependency, '"altered Oxlint config: {}"');
  const edited = yield* step(trial, "dependency", included);
  expect(edited.launch).toBe(true);
  expect(edited.binary).not.toBe(included.binary);
  yield* clean(trial, edited, true);
  yield* trial.fs.writeFileString(file, source);
  yield* trial.fs.remove(dependency);
  return yield* step(trial, "native-revert", edited);
});

const workspace = Effect.gen(function* () {
  const trial = yield* fixture;
  const state = yield* trial.fs.realPath(yield* Testing.temporaryDirectory);
  return { ...trial, state, frozen: yield* identify };
});

Testing.effect("observe native decisions without suppressing owner launches", () =>
  Effect.gen(function* () {
    const trial = yield* workspace;
    const baseline = yield* step(trial, "cold");
    yield* clean(trial, baseline, false);
    const wrapper = yield* controls(trial, baseline);
    const repaired = yield* repairs(trial, wrapper);
    const configured = yield* configuration(trial, repaired);
    const reverted = yield* native(trial, configured);
    expect(reverted.launch).toBe(true);
    expect(reverted.output).toBe(baseline.output);
  }),
);

const outside = Effect.fn(function* (trial: Trial, warm: Effect.Success<ReturnType<typeof step>>) {
  const decision = yield* prediction(trial, warm);
  yield* Console.log(JSON.stringify({ before: "outside-edit", ...decision }));
  const actual = yield* trusted(trial);
  const saved = yield* retain(trial, actual);
  const wrongSkip = !decision.launch && saved.output !== warm.output;
  yield* Console.log(JSON.stringify({ predictor, after: "outside-edit", wrongSkip, actual }));
  expect(actual.cargo.addonFresh).toBe(false);
  expect(actual.binary).not.toBe(warm.binary);
  return { decision, wrongSkip, saved };
});

// A passing negative control means we detected and rejected an unsound
// prediction. Any replacement must select this edit in the ordinary matrix.
Testing.effect("reject the frozen package predictor on an outside input", () =>
  Effect.gen(function* () {
    const trial = yield* workspace;
    const { included, dependency } = yield* edit(trial, "../message.rs");
    const warm = yield* step(trial, "outside-warm", included);
    expect(warm.launch).toBe(false);
    yield* trial.fs.writeFileString(dependency, '"different Oxlint config: {}"');
    const { decision, wrongSkip, saved } = yield* outside(trial, warm);
    expect(decision.launch).toBe(!trial.frozen);
    expect(wrongSkip).toBe(trial.frozen);
    // Priming direct Cargo can rebuild the addon. Keep it after the edit.
    yield* measure(trial, { key: decision.key, ...saved });
  }),
);
