/**
 * Exercise the Oxlint package through Isomer's public client. The owner
 * compares clean Cargo products and probes the relocated package. Isomer
 * owns the snapshot and installation while Cargo remains a trusted tool.
 */
import * as Testing from "effected/bun/testing";
import { Console, Effect } from "effect";
import { expect } from "bun:test";
import { fixture } from "@universe/oxlint-effect/BuildFixture";
import { install } from "#IsomerOxlint";

const qualify = Effect.fn(function* (
  run: Effect.Success<typeof fixture>["run"],
  state: string,
  changed: boolean,
) {
  const result = yield* run({ materialize: (source) => install(state, source, changed) });
  expect(result.cargo.addonFresh).toBe(changed);
  expect(result.comparison?.cargo.addonFresh).toBe(false);
  expect(result.comparison?.binary).toBe(result.binary);
  expect(result.comparison?.interfaces).toBe(result.interfaces);
  expect(result.installedDiagnostics).toBe(result.comparison?.diagnostics);
  yield* Console.log(JSON.stringify({ changed, ...result }));
  return result;
});

Testing.effect("a wrapper edit changes the Isomer installation without recompiling Rust", () =>
  Effect.gen(function* () {
    const { fs, run, tracked, editWrapper } = yield* fixture;
    const state = yield* fs.realPath(yield* Testing.temporaryDirectory);
    yield* tracked;
    const original = yield* qualify(run, state, false);
    yield* editWrapper;
    const changed = yield* qualify(run, state, true);
    expect(changed.cargo.rebuilt).toBe(0);
    expect(changed.binary).toBe(original.binary);
    expect(changed.interfaces).toBe(original.interfaces);
    expect(changed.installedDiagnostics).toBe(original.installedDiagnostics);
  }),
);
