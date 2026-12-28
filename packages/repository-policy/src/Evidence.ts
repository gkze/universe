import { Console, Data, Effect, Runtime, Schema } from "effect";

export class EvidenceError extends Data.TaggedError("EvidenceError")<{
  readonly message: string;
}> {}
/** Keep stdout machine-readable when a completed report fails its gate. */
export class MutationFailure extends Data.TaggedError("MutationFailure")<{
  readonly message: string;
}> {
  public override readonly [Runtime.errorReported] = false;
}
export const digest = (value: string): string =>
  new Bun.CryptoHasher("sha256").update(value).digest("hex");
const text = Schema.NonEmptyString;
const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const relative = text.check(
  Schema.makeFilter(
    (file) =>
      !file.includes("\0") &&
      !file.includes("\\") &&
      file.split("/").every((part) => part !== "" && part !== "." && part !== ".."),
  ),
);
const subject = Schema.Struct({ kind: text, project: relative, name: text });
const metric = Schema.Union([
  Schema.Literal("unavailable"),
  Schema.Struct({ hit: count, found: count }).check(
    Schema.makeFilter(({ hit, found }) => hit <= found),
  ),
]);
export const Metrics = Schema.Struct({ lines: metric, functions: metric, branches: metric });
const tool = {
  suite: text,
  tool: text,
  version: text,
  config: text,
  snapshot: text,
  durationMs: Schema.NullOr(count),
};
export const Profile = Schema.Struct({ ...tool, artifact: relative });
export const Observation = Schema.Struct({ file: relative, metrics: Metrics, suite: text });
export const Source = Schema.Struct({
  file: relative,
  project: relative,
  language: text,
  exclusion: text,
});
const outcomes = Schema.Literals(["killed", "survived", "invalid", "timeout", "untested"]);
const coverage = Schema.Struct({
  kind: Schema.Literal("coverage"),
  profiles: Schema.NonEmptyArray(
    Schema.Struct({ ...Profile.fields, sha256: text, totals: Metrics, includedFiles: count }),
  ),
  inventory: Schema.Array(Source),
  observations: Schema.Array(Observation),
  unobserved: Schema.Array(relative),
});
const mutation = Schema.Struct({
  kind: Schema.Literal("mutation"),
  ...tool,
  results: Schema.Array(
    Schema.Struct({
      id: text,
      subject,
      file: relative,
      witness: text,
      durationMs: count,
      outcome: outcomes,
    }),
  ),
});
export const VerificationReport = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  evidence: Schema.Union([coverage, mutation]),
});
export type VerificationReport = typeof VerificationReport.Type;
export const emit = Effect.fn("policy.emit")(function* (evidence: VerificationReport["evidence"]) {
  yield* Schema.encodeEffect(Schema.fromJsonString(VerificationReport))({
    schemaVersion: 1,
    evidence,
  }).pipe(Effect.flatMap(Console.log));
});
