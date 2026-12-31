/**
 * Schedule eligible work across compatible hosts, deduplicate concurrent
 * requests, verify content-addressed transfers and compare shared execution
 * with local execution including transport overhead.
 */
import * as Scorecard from "#Scorecard";
import { Data, Result, Schema } from "effect";
import { Digest, compareCodeUnits, sha256Hex } from "#Digest";
import { HostPlatform } from "#Platform";

const sharedWallUpperLimit = 0.9;
const sharedCpuUpperLimit = 1.1;
const ratioTolerance = 1e-12;

const nonNegativeInt = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
);

export const OwnerEpoch = Digest;
export type OwnerEpoch = typeof OwnerEpoch.Type;
export const WorkerDescriptor = Schema.Struct({
  hostId: Schema.String,
  platform: HostPlatform,
  toolchainDigest: Digest,
  policyDigest: Digest,
  capabilities: Schema.Array(Schema.String),
  reachable: Schema.Boolean,
});
export type WorkerDescriptor = typeof WorkerDescriptor.Type;

export const BuildWorkUnit = Schema.Struct({
  keyDigest: Digest,
  requiredPlatform: HostPlatform,
  requiredToolchainDigest: Digest,
  requiredPolicyDigest: Digest,
  requiredCapabilities: Schema.Array(Schema.String),
  ownerEpoch: OwnerEpoch,
});
export type BuildWorkUnit = typeof BuildWorkUnit.Type;
export const TransferEnvelope = Schema.Struct({
  keyDigest: Digest,
  ownerEpoch: OwnerEpoch,
  artifactDigest: Digest,
  artifactLength: nonNegativeInt,
  payloadBytes: Schema.Uint8Array,
});
export type TransferEnvelope = typeof TransferEnvelope.Type;

export const VerifiedTransfer = Schema.Struct({
  _tag: Schema.Literal("VerifiedTransfer"),
  keyDigest: Digest,
  ownerEpoch: OwnerEpoch,
  artifactDigest: Digest,
  artifactLength: nonNegativeInt,
  payloadBytes: Schema.Uint8Array,
});
export type VerifiedTransfer = typeof VerifiedTransfer.Type;

export const CohortRequest = Schema.Struct({
  requestId: Schema.String,
  unit: BuildWorkUnit,
  delivery: Schema.String,
  cancellation: Schema.String,
});
export type CohortRequest = typeof CohortRequest.Type;

export const CohortGroup = Schema.Struct({
  keyDigest: Digest,
  unit: BuildWorkUnit,
  eligible: Schema.Boolean,
  executions: nonNegativeInt,
  members: Schema.Array(CohortRequest),
});
export type CohortGroup = typeof CohortGroup.Type;
export const LocalFallback = "local-fallback" as const;
export const WorkerSelection = Schema.Union([WorkerDescriptor, Schema.Literal(LocalFallback)]);
export type WorkerSelection = typeof WorkerSelection.Type;

export const LocalVsShared = Schema.Struct({
  wall: Scorecard.OrderInterval,
  cpu: Scorecard.OrderInterval,
});
export type LocalVsShared = typeof LocalVsShared.Type;

export type RemoteErrorReason =
  | "InvalidWorkUnit"
  | "InvalidEnvelope"
  | "KeyDigestMismatch"
  | "StaleOwnerEpoch"
  | "ArtifactLengthMismatch"
  | "ArtifactDigestMismatch"
  | "InvalidScorecard";

export class RemoteError extends Data.TaggedError("RemoteError")<{
  readonly reason: RemoteErrorReason;
  readonly message: string;
}> {}

const samePlatform = (left: HostPlatform, right: HostPlatform): boolean =>
  left.platform === right.platform &&
  left.os === right.os &&
  left.arch === right.arch &&
  left.rustTarget === right.rustTarget;

const compareWorkers = (left: WorkerDescriptor, right: WorkerDescriptor): number =>
  compareCodeUnits(left.hostId, right.hostId);

const sortedCapabilities = (capabilities: readonly string[]): readonly string[] =>
  [...new Set(capabilities)].toSorted(compareCodeUnits);

const containsAllCapabilities = (
  available: readonly string[],
  required: readonly string[],
): boolean => {
  const present = new Set(available);
  return required.every((capability) => present.has(capability));
};

const sameCapabilities = (left: readonly string[], right: readonly string[]): boolean => {
  const leftSorted = sortedCapabilities(left);
  const rightSorted = sortedCapabilities(right);
  return (
    leftSorted.length === rightSorted.length &&
    leftSorted.every((capability, index) => capability === rightSorted[index])
  );
};

const compatibleWorker = (unit: BuildWorkUnit, worker: WorkerDescriptor): boolean =>
  worker.reachable &&
  samePlatform(worker.platform, unit.requiredPlatform) &&
  worker.toolchainDigest === unit.requiredToolchainDigest &&
  worker.policyDigest === unit.requiredPolicyDigest &&
  containsAllCapabilities(worker.capabilities, unit.requiredCapabilities);

export const selectWorker = (
  unit: BuildWorkUnit,
  workers: readonly WorkerDescriptor[],
): WorkerSelection => {
  const [chosen] = workers
    .filter((worker) => compatibleWorker(unit, worker))
    .toSorted(compareWorkers);
  return chosen ?? LocalFallback;
};

const sameRequirements = (left: BuildWorkUnit, right: BuildWorkUnit): boolean =>
  left.ownerEpoch === right.ownerEpoch &&
  samePlatform(left.requiredPlatform, right.requiredPlatform) &&
  left.requiredToolchainDigest === right.requiredToolchainDigest &&
  left.requiredPolicyDigest === right.requiredPolicyDigest &&
  sameCapabilities(left.requiredCapabilities, right.requiredCapabilities);

const compareUnits = (left: BuildWorkUnit, right: BuildWorkUnit): number => {
  const epochOrder = compareCodeUnits(left.ownerEpoch, right.ownerEpoch);
  return epochOrder === 0
    ? compareCodeUnits(JSON.stringify(left), JSON.stringify(right))
    : epochOrder;
};

export const deduplicateCohort = (requests: readonly CohortRequest[]): readonly CohortGroup[] => {
  const grouped = new Map<Digest, CohortRequest[]>();
  for (const request of requests) {
    const key = request.unit.keyDigest;
    const existing = grouped.get(key);
    if (existing === undefined) {
      grouped.set(key, [request]);
    } else {
      existing.push(request);
    }
  }
  const groups = [...grouped.entries()].flatMap(([keyDigest, members]) => {
    const [first] = members;
    if (first === undefined) {
      return [];
    }
    const canonical = members.map((member) => member.unit).toSorted(compareUnits)[0] ?? first.unit;
    const eligible = members.every((member) => sameRequirements(member.unit, canonical));
    return [
      {
        keyDigest,
        unit: canonical,
        eligible,
        executions: eligible ? 1 : members.length,
        members: [...members],
      },
    ];
  });
  return groups.toSorted((left, right) => compareCodeUnits(left.keyDigest, right.keyDigest));
};

const decodeWorkUnit = Schema.decodeUnknownResult(BuildWorkUnit, { onExcessProperty: "error" });
const decodeEnvelope = Schema.decodeUnknownResult(TransferEnvelope, {
  onExcessProperty: "error",
});

const transferError = (
  reason: RemoteErrorReason,
  message: string,
): Result.Result<never, RemoteError> => Result.fail(new RemoteError({ reason, message }));

const decodeTransfer = (
  unit: BuildWorkUnit,
  envelope: TransferEnvelope,
): Result.Result<
  { readonly unit: BuildWorkUnit; readonly envelope: TransferEnvelope },
  RemoteError
> =>
  Result.gen(function* () {
    const decodedUnit = yield* Result.mapError(
      decodeWorkUnit(unit),
      (error) => new RemoteError({ reason: "InvalidWorkUnit", message: error.message }),
    );
    const decodedEnvelope = yield* Result.mapError(
      decodeEnvelope(envelope),
      (error) => new RemoteError({ reason: "InvalidEnvelope", message: error.message }),
    );
    return { unit: decodedUnit, envelope: decodedEnvelope };
  });

const checkKey = (
  unit: BuildWorkUnit,
  envelope: TransferEnvelope,
): Result.Result<BuildWorkUnit, RemoteError> =>
  envelope.keyDigest === unit.keyDigest
    ? Result.succeed(unit)
    : transferError(
        "KeyDigestMismatch",
        `Transfer key ${envelope.keyDigest} does not match unit ${unit.keyDigest}`,
      );

const checkEpoch = (
  unit: BuildWorkUnit,
  envelope: TransferEnvelope,
): Result.Result<BuildWorkUnit, RemoteError> =>
  envelope.ownerEpoch === unit.ownerEpoch
    ? Result.succeed(unit)
    : transferError(
        "StaleOwnerEpoch",
        `Transfer owner epoch ${envelope.ownerEpoch} does not match current epoch ${unit.ownerEpoch}`,
      );

const checkLength = (envelope: TransferEnvelope): Result.Result<TransferEnvelope, RemoteError> =>
  envelope.payloadBytes.length === envelope.artifactLength
    ? Result.succeed(envelope)
    : transferError(
        "ArtifactLengthMismatch",
        `Transfer payload has ${envelope.payloadBytes.length} byte(s), expected ${envelope.artifactLength}`,
      );

const checkDigest = (envelope: TransferEnvelope): Result.Result<Digest, RemoteError> => {
  const actualDigest = sha256Hex(envelope.payloadBytes);
  return actualDigest === envelope.artifactDigest
    ? Result.succeed(actualDigest)
    : transferError(
        "ArtifactDigestMismatch",
        `Transfer payload digest ${actualDigest} does not match artifact ${envelope.artifactDigest}`,
      );
};

export const verifyTransfer = (
  unit: BuildWorkUnit,
  envelope: TransferEnvelope,
): Result.Result<VerifiedTransfer, RemoteError> =>
  Result.gen(function* () {
    const decoded = yield* decodeTransfer(unit, envelope);
    const keyed = yield* checkKey(decoded.unit, decoded.envelope);
    const fenced = yield* checkEpoch(keyed, decoded.envelope);
    yield* checkLength(decoded.envelope);
    const artifactDigest = yield* checkDigest(decoded.envelope);
    return {
      _tag: "VerifiedTransfer" as const,
      keyDigest: fenced.keyDigest,
      ownerEpoch: fenced.ownerEpoch,
      artifactDigest,
      artifactLength: decoded.envelope.payloadBytes.length,
      payloadBytes: decoded.envelope.payloadBytes,
    };
  });

export const compareLocalVsShared = (
  pairs: readonly Scorecard.PairTiming[],
): Result.Result<LocalVsShared, RemoteError> =>
  Result.map(
    Result.mapError(
      Scorecard.evaluatePairs(pairs, "edit"),
      (error) => new RemoteError({ reason: "InvalidScorecard", message: error.message }),
    ),
    ({ wall, cpu }) => ({
      wall: {
        ...wall,
        limit: sharedWallUpperLimit,
        passed: wall.upper < sharedWallUpperLimit,
      },
      cpu: {
        ...cpu,
        limit: sharedCpuUpperLimit,
        passed: cpu.upper <= sharedCpuUpperLimit + ratioTolerance,
      },
    }),
  );
