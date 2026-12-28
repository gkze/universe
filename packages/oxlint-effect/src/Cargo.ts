import { Data, Effect } from "effect";

export class BuildError extends Data.TaggedError("OxlintBuildError")<{
  readonly message: string;
}> {}

export const toml = (contents: string): Effect.Effect<unknown, BuildError> =>
  Effect.try({
    try: () => Bun.TOML.parse(contents),
    catch: () => new BuildError({ message: "Invalid Cargo manifest or lockfile" }),
  });
