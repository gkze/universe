/**
 * Verify compatible worker selection, local fallback for incompatible hosts,
 * stale-owner fencing, content-addressed transfer checks, concurrent cohort
 * deduplication and transport-inclusive local-versus-shared timing.
 */
import * as Remote from "#Remote";
import { Effect, Option, Result } from "effect";
import { describe, expect, test } from "bun:test";
import { detectPlatform } from "#Platform";
import { sha256Hex } from "#Digest";

const macos = Effect.runSync(detectPlatform("darwin", "arm64"));
const linuxArm64 = Effect.runSync(detectPlatform("linux", "arm64"));
const digest = (text: string): string => sha256Hex(text);
const digestBytes = (bytes: Uint8Array): string => sha256Hex(bytes);
const payload = (text: string): Uint8Array => new TextEncoder().encode(text);
const toolchainDigest = digest("toolchain");
const policyDigest = digest("policy");
const keyDigest = digest("key");
const hex64 = /^[0-9a-f]{64}$/u;
const unit = (overrides: Partial<Remote.BuildWorkUnit> = {}): Remote.BuildWorkUnit => ({
  keyDigest,
  requiredPlatform: macos,
  requiredToolchainDigest: toolchainDigest,
  requiredPolicyDigest: policyDigest,
  requiredCapabilities: ["build", "isolate"],
  ownerEpoch: digest("epoch-1"),
  ...overrides,
});
const worker = (overrides: Partial<Remote.WorkerDescriptor> = {}): Remote.WorkerDescriptor => ({
  hostId: "worker-a",
  platform: macos,
  toolchainDigest,
  policyDigest,
  capabilities: ["build", "isolate"],
  reachable: true,
  ...overrides,
});
const request = (
  requestId: string,
  workUnit: Remote.BuildWorkUnit,
  delivery: string,
): Remote.CohortRequest => ({
  requestId,
  unit: workUnit,
  delivery,
  cancellation: `cancel-${requestId}`,
});
const envelopeFor = (
  workUnit: Remote.BuildWorkUnit,
  body: string,
  overrides: Partial<Remote.TransferEnvelope> = {},
): Remote.TransferEnvelope => {
  const bytes = payload(body);
  return {
    keyDigest: workUnit.keyDigest,
    ownerEpoch: workUnit.ownerEpoch,
    artifactDigest: digestBytes(bytes),
    artifactLength: bytes.length,
    payloadBytes: bytes,
    ...overrides,
  };
};
const chosenHost = (selection: Remote.WorkerSelection): string =>
  selection === Remote.LocalFallback ? Remote.LocalFallback : selection.hostId;
const success = <Value>(result: Result.Result<Value, Remote.RemoteError>): Value => {
  expect(Result.isSuccess(result)).toBe(true);
  return Result.getOrThrow(result);
};
const failure = (result: Result.Result<unknown, Remote.RemoteError>): Remote.RemoteError => {
  expect(Result.isFailure(result)).toBe(true);
  const error = Option.getOrThrow(Result.getFailure(result));
  expect(error._tag).toBe("RemoteError");
  return error;
};
const reason = (result: Result.Result<unknown, Remote.RemoteError>): string =>
  failure(result).reason;
const pairs = (count: number, candidateCpuMs: number, candidateWallMs = 70) =>
  Array.from({ length: count }, () => ({
    baselineWallMs: 100,
    candidateWallMs,
    baselineCpuMs: 80,
    candidateCpuMs,
  }));
describe("selectWorker", () => {
  test("selects a reachable compatible worker deterministically", () => {
    const workers = [
      worker({ hostId: "worker-b" }),
      worker({ hostId: "aaa", reachable: false }),
      worker({ hostId: "worker-a" }),
    ];
    const forward = Remote.selectWorker(unit(), workers);
    const reverse = Remote.selectWorker(unit(), workers.toReversed());
    expect(chosenHost(forward)).toBe("worker-a");
    expect(chosenHost(reverse)).toBe("worker-a");
    expect(forward).toEqual(reverse);
  });
  test("rejects incompatible platforms, toolchains, policies, capabilities and unreachable workers", () => {
    const incompatibleCases: readonly Remote.WorkerDescriptor[][] = [
      [],
      [worker({ reachable: false })],
      [worker({ platform: linuxArm64 })],
      [worker({ toolchainDigest: digest("other-toolchain") })],
      [worker({ policyDigest: digest("other-policy") })],
      [worker({ capabilities: ["build"] })],
      [worker({ capabilities: [] })],
    ];
    for (const workers of incompatibleCases) {
      const selection = Remote.selectWorker(unit(), workers);
      expect(selection).toBe(Remote.LocalFallback);
      expect(chosenHost(selection)).toBe("local-fallback");
    }
    const mixed = Remote.selectWorker(unit(), [
      worker({ hostId: "worker-a", platform: linuxArm64 }),
      worker({ hostId: "worker-b" }),
    ]);
    expect(chosenHost(mixed)).toBe("worker-b");
  });
  test("requires every requested capability to be present on the worker", () => {
    const unitNeeds = unit({ requiredCapabilities: ["build", "isolate", "gpu"] });
    const missing = Remote.selectWorker(unitNeeds, [
      worker({ hostId: "worker-a", capabilities: ["build", "isolate"] }),
    ]);
    expect(missing).toBe(Remote.LocalFallback);
    const present = Remote.selectWorker(unitNeeds, [
      worker({ hostId: "worker-b", capabilities: ["build", "isolate", "gpu", "extra"] }),
    ]);
    expect(chosenHost(present)).toBe("worker-b");
  });
});
describe("deduplicateCohort", () => {
  test("groups concurrent requests by keyDigest and runs eligible work once", () => {
    const first = unit({ keyDigest: digest("key-a") });
    const second = unit({ keyDigest: digest("key-b") });
    const requests = [
      request("r1", first, "pipe:1"),
      request("r2", first, "pipe:2"),
      request("r3", second, "socket:1"),
      request("r4", first, "deferred"),
    ];
    const groups = Remote.deduplicateCohort(requests);
    expect(groups.map((group) => group.keyDigest)).toEqual(
      [first.keyDigest, second.keyDigest].toSorted(),
    );
    const firstGroup = groups.find((group) => group.keyDigest === first.keyDigest);
    const secondGroup = groups.find((group) => group.keyDigest === second.keyDigest);
    expect(firstGroup).toBeDefined();
    expect(secondGroup).toBeDefined();
    if (firstGroup !== undefined) {
      expect(firstGroup.eligible).toBe(true);
      expect(firstGroup.executions).toBe(1);
      expect(firstGroup.unit).toEqual(first);
      expect(firstGroup.members.map((member) => member.requestId)).toEqual(["r1", "r2", "r4"]);
      expect(firstGroup.members.map((member) => member.delivery)).toEqual([
        "pipe:1",
        "pipe:2",
        "deferred",
      ]);
    }
    if (secondGroup !== undefined) {
      expect(secondGroup.eligible).toBe(true);
      expect(secondGroup.executions).toBe(1);
      expect(secondGroup.members.map((member) => member.requestId)).toEqual(["r3"]);
      expect(secondGroup.members.map((member) => member.delivery)).toEqual(["socket:1"]);
    }
    expect(Remote.deduplicateCohort([])).toEqual([]);
  });
  test("does not coalesce requests with mismatched epochs, capabilities or requirements", () => {
    const sharedKey = digest("key-shared");
    const stale = unit({ keyDigest: sharedKey, ownerEpoch: digest("epoch-old") });
    const current = unit({ keyDigest: sharedKey, ownerEpoch: digest("epoch-new") });
    const groups = Remote.deduplicateCohort([
      request("old", stale, "pipe:1"),
      request("new", current, "pipe:2"),
    ]);
    expect(groups).toHaveLength(1);
    const [group] = groups;
    if (group !== undefined) {
      expect(group.keyDigest).toBe(sharedKey);
      expect(group.eligible).toBe(false);
      expect(group.executions).toBe(2);
      const epochs = [stale.ownerEpoch, current.ownerEpoch].toSorted();
      expect(group.unit.ownerEpoch).toBe(epochs[0] ?? stale.ownerEpoch);
      expect(group.members.map((member) => member.requestId)).toEqual(["old", "new"]);
    }
    const policyKey = digest("key-policy");
    const policyA = unit({ keyDigest: policyKey, requiredPolicyDigest: policyDigest });
    const policyB = unit({ keyDigest: policyKey, requiredPolicyDigest: digest("other-policy") });
    const mixed = Remote.deduplicateCohort([
      request("a", policyA, "pipe:a"),
      request("b", policyB, "pipe:b"),
    ]);
    expect(mixed[0]?.eligible).toBe(false);
    expect(mixed[0]?.executions).toBe(2);
    const capabilityKey = digest("key-capabilities");
    const buildOnly = unit({ keyDigest: capabilityKey, requiredCapabilities: ["build"] });
    const isolateOnly = unit({ keyDigest: capabilityKey, requiredCapabilities: ["isolate"] });
    const differentiated = Remote.deduplicateCohort([
      request("c", buildOnly, "pipe:c"),
      request("d", isolateOnly, "pipe:d"),
    ]);
    expect(differentiated[0]?.eligible).toBe(false);
    expect(differentiated[0]?.executions).toBe(2);
  });
});
describe("verifyTransfer", () => {
  test("accepts a complete matching transfer and returns verified bytes", () => {
    const workUnit = unit();
    expect(workUnit.ownerEpoch).toMatch(hex64);
    const verified = success(Remote.verifyTransfer(workUnit, envelopeFor(workUnit, "artifact")));
    expect(verified.keyDigest).toBe(workUnit.keyDigest);
    expect(verified.ownerEpoch).toBe(workUnit.ownerEpoch);
    expect(verified.ownerEpoch).toMatch(hex64);
    expect(verified.artifactDigest).toBe(digestBytes(payload("artifact")));
    expect(verified.artifactLength).toBe(payload("artifact").length);
    expect(verified.payloadBytes).toEqual(payload("artifact"));
    const empty = success(Remote.verifyTransfer(workUnit, envelopeFor(workUnit, "")));
    expect(empty.artifactLength).toBe(0);
    expect(empty.artifactDigest).toBe(digestBytes(new Uint8Array()));
  });
  test("raw transfer envelopes cannot type-check as verified transfers", () => {
    const workUnit = unit();
    const raw = envelopeFor(workUnit, "artifact");
    // @ts-expect-error A raw TransferEnvelope lacks the VerifiedTransfer brand.
    const unverified: Remote.VerifiedTransfer = raw;
    expect(Object.keys(unverified)).not.toContain("_tag");
  });
  test("fences stale owner epochs and mismatched keys", () => {
    const current = unit({ ownerEpoch: digest("epoch-new") });
    const staleEnvelope = envelopeFor(current, "bytes", { ownerEpoch: digest("epoch-old") });
    expect(reason(Remote.verifyTransfer(current, staleEnvelope))).toBe("StaleOwnerEpoch");
    const epochOld = unit({ ownerEpoch: digest("epoch-old") });
    const futureEnvelope = envelopeFor(epochOld, "bytes", { ownerEpoch: digest("epoch-new") });
    expect(reason(Remote.verifyTransfer(epochOld, futureEnvelope))).toBe("StaleOwnerEpoch");
    const wrongKeyEnvelope = envelopeFor(current, "bytes", { keyDigest: digest("other") });
    expect(reason(Remote.verifyTransfer(current, wrongKeyEnvelope))).toBe("KeyDigestMismatch");
  });
  test("rejects corrupt, truncated and malformed transfers with typed RemoteError", () => {
    const workUnit = unit();
    const valid = envelopeFor(workUnit, "payload");
    const corruptEnvelope = envelopeFor(workUnit, "payload", { payloadBytes: payload("qayload") });
    expect(reason(Remote.verifyTransfer(workUnit, corruptEnvelope))).toBe("ArtifactDigestMismatch");
    const truncatedEnvelope = envelopeFor(workUnit, "payload", { payloadBytes: payload("pay") });
    expect(reason(Remote.verifyTransfer(workUnit, truncatedEnvelope))).toBe(
      "ArtifactLengthMismatch",
    );
    const resizedEnvelope = envelopeFor(workUnit, "payload", {
      payloadBytes: payload("pay"),
      artifactLength: payload("pay").length,
    });
    expect(reason(Remote.verifyTransfer(workUnit, resizedEnvelope))).toBe("ArtifactDigestMismatch");
    const badDigestEnvelope = { ...valid, artifactDigest: "bad" };
    expect(reason(Remote.verifyTransfer(workUnit, badDigestEnvelope))).toBe("InvalidEnvelope");
    const badPayloadEnvelope = { ...valid, payloadBytes: "payload" };
    // @ts-expect-error Exercise a malformed payload from an untyped caller.
    const badPayload = Remote.verifyTransfer(workUnit, badPayloadEnvelope);
    expect(reason(badPayload)).toBe("InvalidEnvelope");
    const badUnit = { ...workUnit, ownerEpoch: "not-a-digest" };
    expect(reason(Remote.verifyTransfer(badUnit, valid))).toBe("InvalidWorkUnit");
  });
});
describe("compareLocalVsShared", () => {
  test("measures shared execution including transport against local execution", () => {
    const passing = success(Remote.compareLocalVsShared(pairs(15, 84)));
    expect(passing.wall.limit).toBe(0.9);
    expect(passing.wall.median).toBeCloseTo(0.7, 10);
    expect(passing.cpu.limit).toBe(1.1);
    expect(passing.cpu.median).toBeCloseTo(1.05, 10);
    expect([passing.wall.passed, passing.cpu.passed]).toEqual([true, true]);
    const failing = success(Remote.compareLocalVsShared(pairs(15, 90)));
    expect(failing.wall.passed).toBe(true);
    expect(failing.cpu.passed).toBe(false);
    expect(failing.cpu.upper).toBeCloseTo(1.125, 10);
  });
  test("requires a strict wall upper bound below 0.90x local", () => {
    const slowWall = success(Remote.compareLocalVsShared(pairs(15, 84, 95)));
    expect(slowWall.wall.upper).toBeCloseTo(0.95, 10);
    expect(slowWall.wall.limit).toBe(0.9);
    expect(slowWall.wall.passed).toBe(false);
    expect(slowWall.cpu.passed).toBe(true);
    const fastWall = success(Remote.compareLocalVsShared(pairs(15, 84, 85)));
    expect(fastWall.wall.upper).toBeCloseTo(0.85, 10);
    expect(fastWall.wall.passed).toBe(true);
    expect(fastWall.cpu.passed).toBe(true);
  });
  test("rejects invalid cohorts and pair timings with RemoteError", () => {
    const shortResult = Remote.compareLocalVsShared(pairs(5, 84));
    expect(reason(shortResult)).toBe("InvalidScorecard");
    const invalid = Array.from({ length: 15 }, () => ({
      baselineWallMs: 100,
      candidateWallMs: 70,
      baselineCpuMs: 0,
      candidateCpuMs: 84,
    }));
    expect(reason(Remote.compareLocalVsShared(invalid))).toBe("InvalidScorecard");
    expect(reason(Remote.compareLocalVsShared([]))).toBe("InvalidScorecard");
    const validResult = Remote.compareLocalVsShared(pairs(15, 84));
    expect(Result.isSuccess(validResult)).toBe(true);
  });
});
