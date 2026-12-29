/**
 * In-memory checks for both Oxc projections. The native linter validates
 * the config and applies native rules. hk also runs JS and type-aware rules.
 */
import { Data, Effect, FileSystem, Option, Path, Schema } from "effect";
import { Oxlint, lintText } from "@universe/oxlint-effect";
import { format } from "oxfmt";

class SourceError extends Data.TaggedError("SourceError")<{
  readonly message: string;
}> {}

const policy = Effect.gen(function* () {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const file = path.resolve(import.meta.dir, "../../../.oxlintrc.json");
  const text = yield* fs.readFileString(file);
  const config = yield* Effect.try({
    try: () => Bun.JSONC.parse(text),
    catch: (cause) => new SourceError({ message: `${file}: ${String(cause)}` }),
  });
  return yield* Schema.decodeUnknownEffect(Schema.Record(Schema.String, Schema.Json))(config);
});

export const makeChecker = Effect.gen(function* () {
  const config = yield* policy;
  return Effect.fn("bloodEffect.checkSource")(function* (file: string, source: string) {
    const { code, errors } = yield* Effect.tryPromise({
      try: format.bind(undefined, file, source, {}),
      catch: (cause) => new SourceError({ message: `${file}: ${String(cause)}` }),
    });
    if (errors.length > 0) {
      return yield* new SourceError({
        message: `${file}: ${errors.map((error) => error.message).join("\n")}`,
      });
    }
    const diagnostics = yield* lintText(file, code, config).pipe(Effect.provide(Oxlint.layer));
    if (diagnostics.length > 0) {
      const messages = diagnostics.map(
        (item) => `${Option.getOrElse(item.code, () => item.severity)}: ${item.message}`,
      );
      return yield* new SourceError({ message: `${file}: ${messages.join("\n")}` });
    }
    return code;
  });
});
