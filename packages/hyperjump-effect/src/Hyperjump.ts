/**
 * Effect service port and layer constructors for `@hyperjump/json-schema`.
 */
import { Context, Effect, Layer } from "effect";
import type { Dialect, FormatPack } from "#Dialects";
import { allDialects, loadDialectPacks, loadFormats } from "#Dialects";
import type { HyperjumpFailure } from "#Errors";
import type { HyperjumpService } from "#Service";
import { liveService } from "#Service";

/** Configuration for {@link Hyperjump.layerWith}. */
export type HyperjumpLayerOptions = {
  /** Dialect packs to load into Hyperjump's registry. Defaults to {@link allDialects}. */
  readonly dialects?: readonly Dialect[];
  /** Optional format pack (`"lite"` or `"full"`) to load. */
  readonly formats?: FormatPack;
};

/** Effect service port for `@hyperjump/json-schema`. */
export class Hyperjump extends Context.Service<Hyperjump, HyperjumpService>()(
  "@universe/hyperjump-effect/Hyperjump",
) {
  /** Base live layer without loading additional dialect or format packs. */
  public static readonly baseLayer: Layer.Layer<Hyperjump> = Layer.succeed(Hyperjump, liveService);

  /**
   * Build a live layer after loading the requested dialect and format packs.
   * @param options - Dialects (defaults to all built-in dialects) and optional format pack.
   * @returns A `Layer` providing {@link Hyperjump}.
   */
  public static readonly layerWith = (
    options: HyperjumpLayerOptions = {},
  ): Layer.Layer<Hyperjump, HyperjumpFailure> =>
    Layer.effect(
      Hyperjump,
      Effect.gen(function* () {
        yield* loadDialectPacks(options.dialects ?? allDialects);
        if (options.formats !== undefined) yield* loadFormats(options.formats);

        return liveService;
      }),
    );

  /** Default live layer with every built-in dialect and full format pack loaded. */
  public static readonly layer: Layer.Layer<Hyperjump, HyperjumpFailure> = Hyperjump.layerWith({
    dialects: allDialects,
    formats: "full",
  });
}

export type { HyperjumpService } from "#Service";
