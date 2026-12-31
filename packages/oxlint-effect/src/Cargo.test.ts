/**
 * Exercise Cargo's event boundary without a toolchain. A dependency, a
 * script, or a partial stream cannot stand in for the actual addon build.
 */
import * as Testing from "effected/bun/testing";
import { Effect } from "effect";
import { compilation } from "#Cargo";
import { expect } from "bun:test";

const root = "/project";
const addon = {
  reason: "compiler-artifact",
  manifest_path: `${root}/Cargo.toml`,
  target: { name: "oxlint_effect", kind: ["cdylib"], src_path: `${root}/src/native.rs` },
  filenames: ["/out/liboxlint_effect.dylib"],
  fresh: true,
};
const finished = { reason: "build-finished", success: true };
const dependency = { ...addon, manifest_path: "/dependency/Cargo.toml", fresh: false };
const read = (...messages: readonly unknown[]) =>
  compilation(root, messages.map((message) => JSON.stringify(message)).join("\n"));

Testing.effect("only the root addon supplies freshness, all rebuilt artifacts count", () =>
  Effect.gen(function* () {
    const script = { ...addon, target: { ...addon.target, kind: ["custom-build"] } };
    const result = yield* read(
      dependency,
      script,
      { reason: "build-script-executed" },
      addon,
      finished,
    );
    expect(result).toEqual({ addonFresh: true, rebuilt: 1 });
    expect(yield* read({ ...addon, fresh: false }, finished)).toEqual({
      addonFresh: false,
      rebuilt: 1,
    });
  }),
);

Testing.effect("reject ambiguous or incomplete Cargo evidence", () =>
  Effect.gen(function* () {
    const streams = [
      [finished],
      [dependency, finished],
      [addon],
      [addon, { ...finished, success: false }],
      [addon, addon, finished],
      [addon, finished, finished],
      [addon, finished, dependency],
      [{ ...addon, filenames: [] }, finished],
      [{ ...addon, filenames: [...addon.filenames, "/other"] }, finished],
      [
        addon,
        { ...addon, target: { ...addon.target, kind: ["custom-build", "cdylib"] } },
        finished,
      ],
      [{ ...addon, target: { ...addon.target, name: "other" } }, finished],
      [{ ...addon, target: { ...addon.target, kind: ["lib"] } }, finished],
      [{ ...addon, target: { ...addon.target, src_path: "/other.rs" } }, finished],
      [{ ...addon, fresh: "true" }, finished],
    ];
    for (const stream of streams) {
      expect((yield* Effect.flip(read(...stream)))._tag).toBe("OxlintBuildError");
    }
    yield* Effect.flip(compilation(root, "not JSON"));
    const records = [addon, finished].map((event) => JSON.stringify(event)).join("\n");
    yield* Effect.flip(compilation(root, records, "/private/clean"));
  }),
);
