/**
 * Canonical `Isomer.lock` v1 schema, encoder, strict decoder and cross-lock
 * agreement checks matching the Blood `lock.blood` contract.
 */
// oxlint-disable eslint/max-lines -- Schema, canonical JSON, invariants, and agreement checks form one lock module.
import { Data, Effect, Schema } from "effect";
import { compareCodeUnits, sha256Hex } from "#Digest";

const jsonIndent = 2;
const prefixIdLength = 32;
const slotPattern = /^[\u0020-\u007E]+$/u;
const hex32Pattern = /^[0-9a-f]{32}$/u;
const hex64Pattern = /^[0-9a-f]{64}$/u;
const prefixDomain = "isomer.prefix/v1";

const isWellFormedUTF16 = (value: string): boolean => value.isWellFormed();

export const Slot = Schema.String.check(Schema.isPattern(slotPattern));
export type Slot = typeof Slot.Type;
export const PrefixId = Schema.String.check(Schema.isPattern(hex32Pattern));
export type PrefixId = typeof PrefixId.Type;
const DigestSchema = Schema.String.check(Schema.isPattern(hex64Pattern));

export const ResolutionTarget = Schema.Literals([
  "MacOSARM64",
  "LinuxARM64",
  "LinuxX86_64",
  "Portable",
]);
export type ResolutionTarget = typeof ResolutionTarget.Type;

export const TargetState = Schema.Literals(["Unsupported", "Resolved", "Realized"]);
export type TargetState = typeof TargetState.Type;

export const MirrorEcosystem = Schema.Literals([
  "CargoVendor",
  "SwiftGitCache",
  "BunNodeModules",
  "BloodPackages",
]);
export type MirrorEcosystem = typeof MirrorEcosystem.Type;

export const LockPin = Schema.Struct({
  slot: Slot,
  target: ResolutionTarget,
  state: TargetState,
  fetch_digest: Schema.optionalKey(DigestSchema),
  tree_digest: Schema.optionalKey(DigestSchema),
  prefix_id: Schema.optionalKey(PrefixId),
  requires: Schema.Array(Slot),
  provider_provenance: Schema.optionalKey(Schema.String),
});
export type LockPin = typeof LockPin.Type;

export const LockMirror = Schema.Struct({
  ecosystem: MirrorEcosystem,
  manifest_rel_path: Schema.String,
  manifest_digest: DigestSchema,
  tree_digest: DigestSchema,
  supported_targets: Schema.Array(ResolutionTarget),
});
export type LockMirror = typeof LockMirror.Type;

export const LockV1 = Schema.Struct({
  $schema: Schema.optionalKey(Schema.String),
  schema_version: Schema.Literal(1),
  ingest_semantics_version: Schema.Literal(1),
  supported_targets: Schema.Array(ResolutionTarget),
  pins: Schema.Array(LockPin),
  mirrors: Schema.Array(LockMirror),
});
export type LockV1 = typeof LockV1.Type;

export type LockFailureReason =
  | "InvalidSchema"
  | "InvalidInvariant"
  | "FormattingDrift"
  | "LockDisagreement";

export class LockError extends Data.TaggedError("LockError")<{
  readonly reason: LockFailureReason;
  readonly detail: string;
}> {}

const fail = (reason: LockFailureReason, detail: string): Effect.Effect<never, LockError> =>
  Effect.fail(new LockError({ reason, detail }));

const targetRanking: readonly ResolutionTarget[] = [
  "MacOSARM64",
  "LinuxARM64",
  "LinuxX86_64",
  "Portable",
];
const ecosystemRanking: readonly MirrorEcosystem[] = [
  "CargoVendor",
  "SwiftGitCache",
  "BunNodeModules",
  "BloodPackages",
];

const targetRank = (target: ResolutionTarget): number => targetRanking.indexOf(target);
const ecosystemRank = (ecosystem: MirrorEcosystem): number => ecosystemRanking.indexOf(ecosystem);

export const comparePins = (left: LockPin, right: LockPin): number => {
  const slotOrder = compareCodeUnits(left.slot, right.slot);
  return slotOrder === 0 ? targetRank(left.target) - targetRank(right.target) : slotOrder;
};

export const compareMirrors = (left: LockMirror, right: LockMirror): number => {
  const ecosystemOrder = ecosystemRank(left.ecosystem) - ecosystemRank(right.ecosystem);
  return ecosystemOrder === 0
    ? compareCodeUnits(left.manifest_rel_path, right.manifest_rel_path)
    : ecosystemOrder;
};

const pinKey = (pin: Pick<LockPin, "slot" | "target">): string => `${pin.slot}\0${pin.target}`;

const strictlySorted = <Value>(
  values: readonly Value[],
  compare: (left: Value, right: Value) => number,
): boolean => {
  for (let index = 1; index < values.length; index += 1) {
    const previous = values[index - 1];
    const current = values[index];
    if (previous === undefined || current === undefined || compare(previous, current) >= 0)
      return false;
  }
  return true;
};

const strictlySortedTargets = (targets: readonly ResolutionTarget[]): boolean => {
  for (let index = 1; index < targets.length; index += 1) {
    const previous = targets[index - 1];
    const current = targets[index];
    if (
      previous === undefined ||
      current === undefined ||
      targetRank(current) <= targetRank(previous)
    )
      return false;
  }
  return true;
};

const validRelPath = (value: string): boolean => {
  if (value === ".") return true;
  if (value.length === 0 || value.startsWith("/")) return false;
  return value
    .split("/")
    .every((part) => part.length > 0 && part !== "." && part !== ".." && slotPattern.test(part));
};

const compatibleTargets = (target: ResolutionTarget): readonly ResolutionTarget[] =>
  target === "Portable" ? ["Portable"] : [target, "Portable"];

const slotProblem = (pin: LockPin): string | undefined =>
  slotPattern.test(pin.slot) ? undefined : `Invalid pin slot ${JSON.stringify(pin.slot)}`;

const digestProblem = (pin: LockPin): string | undefined => {
  const name = `${pin.slot}/${pin.target}`;
  if (pin.fetch_digest !== undefined && !hex64Pattern.test(pin.fetch_digest))
    return `Pin ${name} has an invalid fetch_digest`;
  if (pin.tree_digest !== undefined && !hex64Pattern.test(pin.tree_digest))
    return `Pin ${name} has an invalid tree_digest`;
  if (pin.prefix_id !== undefined && !hex32Pattern.test(pin.prefix_id))
    return `Pin ${name} has an invalid prefix_id`;
  if (pin.provider_provenance !== undefined && !isWellFormedUTF16(pin.provider_provenance))
    return `Pin ${name} has a lone UTF-16 surrogate in provider_provenance`;
  return undefined;
};

const stateProblem = (pin: LockPin): string | undefined => {
  const name = `${pin.slot}/${pin.target}`;
  if (pin.state === "Realized" && (pin.fetch_digest === undefined || pin.tree_digest === undefined))
    return `Realized pin ${name} requires fetch_digest and tree_digest`;
  if (pin.state === "Resolved" && (pin.fetch_digest === undefined || pin.tree_digest !== undefined))
    return `Resolved pin ${name} requires fetch_digest and forbids tree_digest`;
  if (
    pin.state === "Unsupported" &&
    (pin.fetch_digest !== undefined || pin.tree_digest !== undefined || pin.prefix_id !== undefined)
  )
    return `Unsupported pin ${name} forbids fetch_digest, tree_digest and prefix_id`;
  return undefined;
};

const requiresProblem = (pin: LockPin): string | undefined => {
  const name = `${pin.slot}/${pin.target}`;
  const invalid = pin.requires.find((requirement) => !slotPattern.test(requirement));
  if (invalid !== undefined)
    return `Pin ${name} requires an invalid slot ${JSON.stringify(invalid)}`;
  if (!strictlySorted(pin.requires, compareCodeUnits))
    return `Pin ${name} requires must be strictly sorted and deduplicated`;
  return undefined;
};

// A pin that can be used cannot depend on one that cannot.
const unusableRequirement = (
  pin: LockPin,
  pinIndex: ReadonlyMap<string, LockPin>,
): string | undefined =>
  pin.state === "Unsupported"
    ? undefined
    : pin.requires.find((requirement) => {
        const provider = compatibleTargets(pin.target)
          .map((target) => pinIndex.get(`${requirement}\0${target}`))
          .find((candidate) => candidate !== undefined);
        return provider?.state === "Unsupported";
      });

const validatePin = (
  pin: LockPin,
  pinIndex: ReadonlyMap<string, LockPin>,
): Effect.Effect<void, LockError> =>
  Effect.gen(function* () {
    const problem =
      slotProblem(pin) ?? digestProblem(pin) ?? stateProblem(pin) ?? requiresProblem(pin);
    if (problem !== undefined) yield* fail("InvalidInvariant", problem);
    const missing = pin.requires.find(
      (requirement) =>
        !compatibleTargets(pin.target).some((target) => pinIndex.has(`${requirement}\0${target}`)),
    );
    if (missing !== undefined)
      yield* fail(
        "InvalidInvariant",
        `Pin ${pin.slot}/${pin.target} requires missing pin ${missing}`,
      );
    const unusable = unusableRequirement(pin, pinIndex);
    if (unusable !== undefined)
      yield* fail(
        "InvalidInvariant",
        `Pin ${pin.slot}/${pin.target} requires Unsupported pin ${unusable}`,
      );
  });

type RequirementGraph = {
  readonly adjacency: readonly (readonly number[])[];
  readonly indegree: readonly number[];
};

const requirementTargets = (
  pin: LockPin,
  indexByKey: ReadonlyMap<string, number>,
): readonly number[] =>
  pin.requires.flatMap((requirement) => {
    const requiredIndex = compatibleTargets(pin.target)
      .map((target) => indexByKey.get(`${requirement}\0${target}`))
      .find((candidate) => candidate !== undefined);
    return requiredIndex === undefined ? [] : [requiredIndex];
  });

const countIndegree = (targets: readonly number[], indegree: number[]): void => {
  for (const target of targets) indegree[target] = (indegree[target] ?? 0) + 1;
};

const buildGraph = (pins: readonly LockPin[]): RequirementGraph => {
  const keys = pins.map((pin) => pinKey(pin));
  const indexByKey = new Map(keys.map((key, index) => [key, index] as const));
  const edges = pins.map((pin) => requirementTargets(pin, indexByKey));
  const indegree = keys.map(() => 0);
  for (const targets of edges) countIndegree(targets, indegree);
  return { adjacency: edges, indegree };
};

type KahnState = {
  readonly adjacency: readonly (readonly number[])[];
  readonly indegree: number[];
  readonly ready: number[];
};

const relaxNeighbors = (state: KahnState, current: number): void => {
  for (const neighbor of state.adjacency[current] ?? []) {
    const next = (state.indegree[neighbor] ?? 0) - 1;
    state.indegree[neighbor] = next;
    if (next === 0) state.ready.push(neighbor);
  }
};

const isAcyclic = (graph: RequirementGraph): boolean => {
  const state: KahnState = {
    adjacency: graph.adjacency,
    indegree: [...graph.indegree],
    ready: graph.indegree.flatMap((value, index) => (value === 0 ? [index] : [])),
  };
  let processed = 0;
  while (state.ready.length > 0) {
    const current = state.ready.shift();
    if (current === undefined) return false;
    processed += 1;
    relaxNeighbors(state, current);
  }
  return processed === graph.adjacency.length;
};

const versionsProblem = (lock: LockV1): string | undefined => {
  if (lock.schema_version !== 1) return "Unsupported schema_version";
  if (lock.ingest_semantics_version !== 1) return "Unsupported ingest_semantics_version";
  if (lock.$schema !== undefined && !isWellFormedUTF16(lock.$schema))
    return "Lock $schema has a lone UTF-16 surrogate";
  return undefined;
};

const orderingProblem = (lock: LockV1): string | undefined => {
  if (!strictlySorted(lock.pins, comparePins))
    return "pins must be strictly sorted by (slot, target)";
  if (!strictlySorted(lock.mirrors, compareMirrors))
    return "mirrors must be strictly sorted by (ecosystem, manifest_rel_path)";
  return undefined;
};

const targetsProblem = (lock: LockV1): string | undefined => {
  if (lock.supported_targets.length === 0) return "supported_targets must not be empty";
  if (!strictlySortedTargets(lock.supported_targets))
    return "supported_targets must be strictly sorted and deduplicated";
  const stray = lock.pins.find((pin) => !lock.supported_targets.includes(pin.target));
  if (stray !== undefined)
    return `Pin ${stray.slot}/${stray.target} names a target the lock does not support`;
  return undefined;
};

const mirrorProblem = (
  mirror: LockMirror,
  supportedTargets: readonly ResolutionTarget[],
): string | undefined => {
  const name = `${mirror.ecosystem}/${mirror.manifest_rel_path}`;
  if (!isWellFormedUTF16(mirror.manifest_rel_path) || !validRelPath(mirror.manifest_rel_path))
    return `Mirror ${name} has an invalid manifest_rel_path`;
  if (!hex64Pattern.test(mirror.manifest_digest))
    return `Mirror ${name} has an invalid manifest_digest`;
  if (!hex64Pattern.test(mirror.tree_digest)) return `Mirror ${name} has an invalid tree_digest`;
  if (mirror.supported_targets.length === 0 || !strictlySortedTargets(mirror.supported_targets))
    return `Mirror ${name} supported_targets must be non-empty, strictly sorted and deduplicated`;
  const unsupported = mirror.supported_targets.find((target) => !supportedTargets.includes(target));
  if (unsupported !== undefined)
    return `Mirror ${name} target ${unsupported} is not supported by the lock`;
  return undefined;
};

export const validateLockInvariants = (lock: LockV1): Effect.Effect<void, LockError> =>
  Effect.gen(function* () {
    const mirrorFailure = lock.mirrors
      .map((mirror) => mirrorProblem(mirror, lock.supported_targets))
      .find((problem) => problem !== undefined);
    const problem =
      versionsProblem(lock) ?? orderingProblem(lock) ?? targetsProblem(lock) ?? mirrorFailure;
    if (problem !== undefined) yield* fail("InvalidInvariant", problem);
    const pinIndex = new Map(lock.pins.map((pin) => [pinKey(pin), pin] as const));
    for (const pin of lock.pins) yield* validatePin(pin, pinIndex);
    if (!isAcyclic(buildGraph(lock.pins)))
      yield* fail("InvalidInvariant", "Lock requires contain a cycle");
  });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && Boolean(value);

const canonicalize = (value: unknown): unknown => {
  if (value === undefined) return undefined;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean")
    return value;
  if (Array.isArray(value)) return value.map((item) => canonicalize(item));
  if (!isRecord(value)) return undefined;
  const entries = Object.entries(value)
    .flatMap(([key, item]) => {
      const normalized = canonicalize(item);
      return normalized === undefined ? [] : ([[key, normalized]] as const);
    })
    .toSorted(([left], [right]) => compareCodeUnits(left, right));
  return Object.fromEntries(entries);
};

const encodePin = (pin: LockPin): Record<string, unknown> => ({
  slot: pin.slot,
  target: pin.target,
  state: pin.state,
  fetch_digest: pin.fetch_digest,
  tree_digest: pin.tree_digest,
  prefix_id: pin.prefix_id,
  requires: [...pin.requires],
  provider_provenance: pin.provider_provenance,
});

const encodeMirror = (mirror: LockMirror): Record<string, unknown> => ({
  ecosystem: mirror.ecosystem,
  manifest_rel_path: mirror.manifest_rel_path,
  manifest_digest: mirror.manifest_digest,
  tree_digest: mirror.tree_digest,
  supported_targets: [...mirror.supported_targets],
});

export const encodeLockCanonical = (lock: LockV1): string => {
  const value = {
    $schema: lock.$schema,
    schema_version: lock.schema_version,
    ingest_semantics_version: lock.ingest_semantics_version,
    supported_targets: [...lock.supported_targets],
    pins: lock.pins.map((pin) => encodePin(pin)),
    mirrors: lock.mirrors.map((mirror) => encodeMirror(mirror)),
  };
  const text = JSON.stringify(canonicalize(value), undefined, jsonIndent);
  return text === undefined ? "" : `${text}\n`;
};

const decodeLockJson = Schema.decodeEffect(Schema.fromJsonString(LockV1), {
  onExcessProperty: "error",
});

export const decodeLockCanonical = (text: string): Effect.Effect<LockV1, LockError> =>
  Effect.gen(function* () {
    const decoded = yield* decodeLockJson(text).pipe(
      Effect.mapError((cause) => new LockError({ reason: "InvalidSchema", detail: String(cause) })),
    );
    yield* validateLockInvariants(decoded);
    if (encodeLockCanonical(decoded) !== text)
      yield* fail("FormattingDrift", "Isomer.lock is not in canonical 2-space sorted-key format");
    return decoded;
  });

export const computePrefixId = (
  target: ResolutionTarget,
  canonicalResolvedInputs: string,
): string =>
  sha256Hex(`${prefixDomain}\0${target}\0${canonicalResolvedInputs}`).slice(0, prefixIdLength);

const requiresAgree = (
  workspaceRequires: readonly string[],
  deviceRequires: readonly string[],
): boolean =>
  workspaceRequires.length === deviceRequires.length &&
  workspaceRequires.every((slot, index) => slot === deviceRequires[index]);

const pinsAgree = (workspacePin: LockPin, devicePin: LockPin): boolean =>
  workspacePin.state === devicePin.state &&
  workspacePin.fetch_digest === devicePin.fetch_digest &&
  workspacePin.tree_digest === devicePin.tree_digest &&
  workspacePin.prefix_id === devicePin.prefix_id &&
  requiresAgree(workspacePin.requires, devicePin.requires);

const effectivePin = (
  pins: ReadonlyMap<string, LockPin>,
  slot: string,
  target: ResolutionTarget,
): LockPin | undefined => {
  const exact = pins.get(pinKey({ slot, target }));
  if (exact !== undefined) return exact;
  return target === "Portable" ? undefined : pins.get(pinKey({ slot, target: "Portable" }));
};

type AgreementConflict = {
  readonly slot: string;
  readonly target: ResolutionTarget;
  readonly workspacePin: LockPin;
  readonly devicePin: LockPin;
};

type AgreementIndex = {
  readonly workspace: ReadonlyMap<string, LockPin>;
  readonly device: ReadonlyMap<string, LockPin>;
  readonly sharedTargets: readonly ResolutionTarget[];
};

const agreementConflict = (index: AgreementIndex, slot: string): AgreementConflict | undefined => {
  for (const target of index.sharedTargets) {
    const workspacePin = effectivePin(index.workspace, slot, target);
    const devicePin = effectivePin(index.device, slot, target);
    if (
      workspacePin !== undefined &&
      devicePin !== undefined &&
      !pinsAgree(workspacePin, devicePin)
    )
      return { slot, target, workspacePin, devicePin };
  }
  return undefined;
};

const agreementSlots = (workspaceLock: LockV1, deviceLock: LockV1): readonly string[] =>
  [
    ...new Set([
      ...workspaceLock.pins.map((pin) => pin.slot),
      ...deviceLock.pins.map((pin) => pin.slot),
    ]),
  ].toSorted(compareCodeUnits);

const agreementIndex = (workspaceLock: LockV1, deviceLock: LockV1): AgreementIndex => ({
  workspace: new Map(workspaceLock.pins.map((pin) => [pinKey(pin), pin] as const)),
  device: new Map(deviceLock.pins.map((pin) => [pinKey(pin), pin] as const)),
  sharedTargets: workspaceLock.supported_targets.filter((target) =>
    deviceLock.supported_targets.includes(target),
  ),
});

const findAgreementConflict = (
  workspaceLock: LockV1,
  deviceLock: LockV1,
  overrides: ReadonlySet<string>,
): AgreementConflict | undefined => {
  const index = agreementIndex(workspaceLock, deviceLock);
  for (const slot of agreementSlots(workspaceLock, deviceLock))
    if (!overrides.has(slot)) {
      const conflict = agreementConflict(index, slot);
      if (conflict !== undefined) return conflict;
    }
  return undefined;
};

export const checkLockAgreement = (
  workspaceLock: LockV1,
  deviceLock: LockV1,
  allowedOverrides: readonly string[] = [],
): Effect.Effect<void, LockError> =>
  Effect.gen(function* () {
    yield* validateLockInvariants(workspaceLock);
    yield* validateLockInvariants(deviceLock);
    const invalidOverride = allowedOverrides.find((slot) => !slotPattern.test(slot));
    if (invalidOverride !== undefined)
      yield* fail("InvalidInvariant", `Invalid override slot ${JSON.stringify(invalidOverride)}`);
    const conflict = findAgreementConflict(workspaceLock, deviceLock, new Set(allowedOverrides));
    if (conflict !== undefined)
      yield* fail(
        "LockDisagreement",
        `Device lock disagrees with workspace lock for ${conflict.slot}/${conflict.target} (workspace ${conflict.workspacePin.target}, device ${conflict.devicePin.target})`,
      );
  });
