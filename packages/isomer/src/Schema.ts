import { Schema } from "effect";

const safeIndex = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
);
export const Rule = Schema.Union([
  Schema.Struct({ Flag: Schema.Struct({ slot: safeIndex }) }),
  Schema.Struct({ Present: Schema.Struct({ slot: safeIndex }) }),
  Schema.Struct({ Negate: Schema.Struct({ child: safeIndex }) }),
  Schema.Struct({
    Select: Schema.Struct({
      condition: safeIndex,
      yes: safeIndex,
      no: safeIndex,
    }),
  }),
]);
export const Input = Schema.Union([
  Schema.Struct({ Flag: Schema.Struct({ value: Schema.Boolean }) }),
  Schema.Literal("Missing"),
  Schema.Struct({ Content: Schema.Struct({ text: Schema.String }) }),
  Schema.Literal("Denied"),
  Schema.Literal("Failed"),
]);
export const Observation = Schema.Struct({
  input: Input,
  tracked: Schema.Boolean,
});
export const Request = Schema.Struct({
  goal: safeIndex,
  rules: Schema.Array(Rule),
  inputs: Schema.Array(Observation),
});
export const Error = Schema.Union([
  Schema.Struct({ UnknownGoal: Schema.Struct({ goal: safeIndex }) }),
  Schema.Struct({ UnknownInput: Schema.Struct({ slot: safeIndex }) }),
  Schema.Struct({ Denied: Schema.Struct({ slot: safeIndex }) }),
  Schema.Struct({ Failed: Schema.Struct({ slot: safeIndex }) }),
  Schema.Struct({ WrongKind: Schema.Struct({ slot: safeIndex }) }),
  Schema.Struct({ Cycle: Schema.Struct({ goal: safeIndex }) }),
  Schema.Literal("InvalidRequest"),
  Schema.Literal("Storage"),
  Schema.Literal("Unavailable"),
  Schema.Literal("Limit"),
]);
export const Evidence = Schema.Union([
  Schema.Struct({
    Read: Schema.Struct({
      slot: safeIndex,
      input: Input,
      tracked: Schema.Boolean,
    }),
  }),
  Schema.Struct({ Negate: Schema.Struct({ child: safeIndex }) }),
  Schema.Struct({
    Select: Schema.Struct({
      condition: safeIndex,
      selected: safeIndex,
    }),
  }),
]);
export const Record = Schema.Struct({
  goal: safeIndex,
  answer: Schema.Boolean,
  evidence: Evidence,
});
export const Evaluation = Schema.Struct({
  answer: Schema.Boolean,
  records: Schema.Array(Record),
  tracked: Schema.Boolean,
});
export const Reply = Schema.Union([
  Schema.Struct({
    Success: Schema.Struct({
      evaluation: Evaluation,
      reused: safeIndex,
    }),
  }),
  Schema.Struct({ Failure: Schema.Struct({ error: Error }) }),
]);
export const OwnerReply = Schema.Struct({
  generation: Schema.String,
  reply: Reply,
});
export const Projection = Schema.Struct({
  arguments: Schema.Array(Schema.String),
  input: Schema.String,
});
export const Projected = Schema.Union([
  Schema.Struct({
    Success: Schema.Struct({
      source: Schema.String,
      reused: Schema.Boolean,
    }),
  }),
  Schema.Struct({ Failure: Schema.Struct({ error: Error }) }),
  Schema.Struct({ Rejected: Schema.Struct({ diagnostic: Schema.String }) }),
]);
export const Platform = Schema.Union([
  Schema.Literal("MacOSArm64"),
  Schema.Literal("LinuxArm64"),
  Schema.Literal("LinuxX86_64"),
]);
export const Platforms = Schema.Struct({
  execution: Platform,
  target: Platform,
});
export const ArtifactKind = Schema.Union([
  Schema.Literal("File"),
  Schema.Literal("Directory"),
  Schema.Literal("Tool"),
  Schema.Literal("Executable"),
  Schema.Literal("Receipt"),
]);
const field17 = Schema.Array(Schema.String);
const field18 = Schema.Array(Schema.String);
export const Instruction = Schema.Union([
  Schema.Struct({ Text: Schema.Struct({ content: Schema.String }) }),
  Schema.Struct({ Tree: Schema.Struct({ names: field17 }) }),
  Schema.Struct({ Source: Schema.Struct({ path: Schema.String }) }),
  Schema.Struct({
    Tool: Schema.Struct({
      path: Schema.String,
      platform: Platform,
    }),
  }),
  Schema.Struct({
    SwiftProduct: Schema.Struct({
      package: Schema.String,
      product: Schema.String,
    }),
  }),
  Schema.Struct({
    Action: Schema.Struct({
      arguments: field18,
      output: Schema.String,
    }),
  }),
  Schema.Literal("MacApplication"),
  Schema.Struct({ Materialize: Schema.Struct({ destination: Schema.String }) }),
]);
export const Proposal = Schema.Struct({
  platforms: Platforms,
  instructions: Schema.Array(Instruction),
  expected: ArtifactKind,
});
export const Requirement = Schema.Union([
  Schema.Literal("Pure"),
  Schema.Literal("Observe"),
  Schema.Literal("Isolate"),
  Schema.Literal("Reconcile"),
]);
export const Identity = Schema.Union([
  Schema.Struct({ Content: Schema.Struct({ sha256: Schema.String }) }),
  Schema.Literal("Pending"),
]);
export const Step = Schema.Struct({
  kind: ArtifactKind,
  requirement: Requirement,
  dependencies: Schema.Array(safeIndex),
  identity: Identity,
});
const field24 = Schema.Array(Step);
export const Planned = Schema.Union([
  Schema.Struct({
    Success: Schema.Struct({
      proposal: Proposal,
      steps: field24,
    }),
  }),
  Schema.Struct({ Failure: Schema.Struct({ error: Error }) }),
]);
