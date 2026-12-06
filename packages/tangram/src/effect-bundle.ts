/**
 * Entrypoint bundled in-process by `scripts/build-runtime.ts` into
 * `src/generated/effect.tg.js` for Tangram's embedded JavaScript runtime.
 *
 * `installTangramShims` runs first so `TextEncoder`, `TextDecoder`, and
 * `queueMicrotask` exist before Effect's modules evaluate.
 */
// oxlint-disable-next-line import/no-unassigned-import -- side-effect import must evaluate before `export * from "effect"` constructs top-level `TextEncoder`.
import "#tangram-shim";

// oxlint-disable-next-line oxc/no-barrel-file -- intentional bundle entrypoint packing effect into src/generated/effect.tg.js for Tangram.
export * from "effect";
