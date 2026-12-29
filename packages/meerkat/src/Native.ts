/**
 * The scoped lint toolchain must live through assembly or the Swift suite.
 */
import { assembleBundle, bundleOptions, packageRoot, testSuite } from "#Build";
import type { BuildOptions } from "#Build";
import { Effect } from "effect";
import { prepareRuntime } from "#RuntimeBuild";

export const buildMeerkat = Effect.fn("meerkat.build")(function* (
  options: BuildOptions,
  distribute?: boolean,
) {
  const publication = yield* bundleOptions(options, distribute ?? false);
  const root = yield* packageRoot();
  const { tools, minimumMacOS } = yield* prepareRuntime(root);
  yield* assembleBundle(root, tools, { publication, minimumMacOS });
}, Effect.scoped);

export const testMeerkat = packageRoot().pipe(
  Effect.flatMap((root) =>
    testSuite(root, prepareRuntime(root).pipe(Effect.map(({ tools }) => tools))),
  ),
  Effect.scoped,
);
