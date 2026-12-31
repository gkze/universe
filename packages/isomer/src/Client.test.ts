/**
 * Check the public Client and Protocol boundary with generated request and
 * reply variants. Invalid callers must fail before they can trigger a build.
 */
import * as Testing from "effected/bun/testing";
import { decodeReply, encodeRequest } from "#Protocol";
import { Effect } from "effect";
import { Files } from "#Goals";
import { buildGoal } from "#Build";
import { evaluate } from "#Client";
import { expect } from "bun:test";
import { plan } from "#Requests";

Testing.effect("preserves native request and reply variants", () =>
  Effect.gen(function* () {
    const request = {
      goal: 1,
      rules: [{ Present: { slot: 0 } }, { Negate: { child: 0 } }],
      inputs: [{ input: "Missing", tracked: true }],
    } as const;
    expect(yield* encodeRequest(request)).toBe(JSON.stringify(request));
    const reply = {
      evaluation: {
        answer: true,
        records: [
          { goal: 0, answer: false, evidence: { Read: { slot: 0, ...request.inputs[0] } } },
          { goal: 1, answer: true, evidence: { Negate: { child: 0 } } },
        ],
        tracked: true,
      },
      reused: 0,
    } as const;
    expect(yield* decodeReply(JSON.stringify({ Success: reply }))).toEqual({ Success: reply });
    for (const error of ["Storage", { Cycle: { goal: 1 } }, { Failed: { slot: 0 } }] as const) {
      const failed = { Failure: { error } } as const;
      expect(yield* decodeReply(JSON.stringify({ Failure: { error } }))).toEqual(failed);
    }
  }),
);

Testing.effect("rejects malformed messages and indices outside the safe integer range", () =>
  Effect.gen(function* () {
    for (const goal of [-1, Number.MAX_SAFE_INTEGER + 1, Number.NaN]) {
      const failure = yield* Effect.flip(encodeRequest({ goal, rules: [], inputs: [] }));
      expect(failure._tag).toBe("SchemaError");
    }
    for (const text of [
      "invalid",
      '{"Failure":{"error":"Unexpected"}}',
      '{"Failure":{"error":{"Cycle":{"goal":0,"slot":1}}}}',
      '{"Failure":{"error":{"Cycle":{"goal":0},"UnknownGoal":{"goal":1}}}}',
      '{"Success":{"evaluation":{"answer":false,"records":[],"tracked":false}}}',
      '{"Failure":{"error":"Storage"},"Success":{}}',
    ]) {
      expect((yield* Effect.flip(decodeReply(text)))._tag).toBe("SchemaError");
    }
  }),
);

Testing.effect("an unknown goal cannot fall through to bootstrap", () =>
  Effect.gen(function* () {
    // @ts-expect-error Exercise an untyped caller with a misspelled discriminator.
    const invalid = evaluate({ target: "plna" });
    expect(yield* Effect.flip(invalid)).toMatchObject({ _tag: "InvalidRequest" });
  }),
);

Testing.effect("even a complete provider request is outside the generic client", () =>
  Effect.gen(function* () {
    for (const target of ["bindings", "build"] as const) {
      // @ts-expect-error Neither target can be reached from a generic request.
      const rejected = evaluate({ target, check: false, fresh: false });
      expect(yield* Effect.flip(rejected)).toMatchObject({ _tag: "InvalidRequest" });
    }
  }),
);

Testing.effect("a malformed build cannot implicitly select regeneration", () =>
  Effect.gen(function* () {
    // @ts-expect-error JavaScript callers can omit the write policy.
    const missing = buildGoal({ target: "build", fresh: true });
    // @ts-expect-error JavaScript callers can pass a false-like string.
    const invalid = buildGoal({ target: "bindings", check: false, fresh: "false" });
    expect(yield* Effect.flip(missing)).toMatchObject({ _tag: "OwnershipError" });
    expect(yield* Effect.flip(invalid)).toMatchObject({ _tag: "OwnershipError" });
  }),
);

Testing.effect("an uncloneable observation cannot fall through to unchecked realization", () =>
  Effect.gen(function* () {
    const goal = plan(Files.text("input"), { execution: "MacOSARM64", target: "MacOSARM64" });
    const invalid = evaluate({
      target: "realize",
      plan: goal,
      state: "/unused",
      sources: "/unused",
      // @ts-expect-error JavaScript callers can supply a function as evidence.
      reads: [() => "missing"],
    });
    expect(yield* Effect.flip(invalid)).toMatchObject({ _tag: "InvalidRequest" });
  }),
);
