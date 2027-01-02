/**
 * Verify canonical Isomer.lock v1 encoding, strict decoding and invariants,
 * deterministic prefix ids and cross-lock agreement.
 */
// oxlint-disable eslint/max-lines -- Fixture builders and canonical lock scenarios stay together in one suite.
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path } from "effect";
import type { LockError, LockMirror, LockPin, LockV1, ResolutionTarget } from "#Lock";
import {
  checkLockAgreement,
  computePrefixId,
  decodeLockCanonical,
  encodeLockCanonical,
  validateLockInvariants,
} from "#Lock";
import { describe, expect, test } from "bun:test";

const digestOf = (character: string): string => character.repeat(64);
const digestA = digestOf("a");
const digestB = digestOf("b");
const digestC = digestOf("c");
const digestD = digestOf("d");
const digestE = digestOf("e");
const digestF = digestOf("f");
const digest0 = digestOf("0");
const prefixId = "0123456789abcdef0123456789abcdef";

const resolved = (
  ...[slot, target, fetch, requires = []]: readonly [
    slot: string,
    target: ResolutionTarget,
    fetch: string,
    requires?: readonly string[],
  ]
): LockPin => ({
  slot,
  target,
  state: "Resolved",
  fetch_digest: fetch,
  requires,
});

const realized = (
  ...[slot, target, fetch, tree, requires = []]: readonly [
    slot: string,
    target: ResolutionTarget,
    fetch: string,
    tree: string,
    requires?: readonly string[],
  ]
): LockPin => ({
  slot,
  target,
  state: "Realized",
  fetch_digest: fetch,
  tree_digest: tree,
  requires,
});

const unsupported = (slot: string, target: ResolutionTarget): LockPin => ({
  slot,
  target,
  state: "Unsupported",
  requires: [],
});

const mirror = (
  ...[
    ecosystem,
    manifest_rel_path,
    manifest_digest,
    tree_digest,
    supported_targets = ["MacOSARM64", "LinuxARM64"],
  ]: readonly [
    ecosystem: LockMirror["ecosystem"],
    manifest_rel_path: string,
    manifest_digest: string,
    tree_digest: string,
    supported_targets?: readonly ResolutionTarget[],
  ]
): LockMirror => ({
  ecosystem,
  manifest_rel_path,
  manifest_digest,
  tree_digest,
  supported_targets: [...supported_targets],
});

const minimal: LockV1 = {
  schema_version: 1,
  ingest_semantics_version: 1,
  supported_targets: ["MacOSARM64"],
  pins: [resolved("tool", "MacOSARM64", digestA)],
  mirrors: [],
};

const targetOrder: readonly ResolutionTarget[] = [
  "MacOSARM64",
  "LinuxARM64",
  "LinuxX86_64",
  "Portable",
];

// A lock that supports macOS and every target its pins name.
const lockWithPins = (pins: readonly LockPin[]): LockV1 => ({
  schema_version: 1,
  ingest_semantics_version: 1,
  supported_targets: targetOrder.filter(
    (target) => target === "MacOSARM64" || pins.some((pin) => pin.target === target),
  ),
  pins: [...pins],
  mirrors: [],
});

const validLock: LockV1 = {
  schema_version: 1,
  ingest_semantics_version: 1,
  supported_targets: ["MacOSARM64", "LinuxARM64", "Portable"],
  pins: [
    {
      ...realized("bun-tooling", "MacOSARM64", digestA, digestB, ["python-tooling"]),
      prefix_id: prefixId,
      provider_provenance: "mise@2026.12",
    },
    resolved("bun-tooling", "Portable", digestC),
    resolved("python-tooling", "MacOSARM64", digestD),
    unsupported("python-tooling", "LinuxARM64"),
  ],
  mirrors: [
    mirror("CargoVendor", ".", digestE, digestF),
    mirror("SwiftGitCache", "packages/sequoia-keystore", digest0, digestA),
    mirror("BunNodeModules", "packages/meerkat", digestC, digestD),
    mirror("BloodPackages", "packages/isomer", digestA, digestB),
  ],
};

const parityLock: LockV1 = {
  $schema: "./packages/isomer/schemas/isomer-lock.v1.schema.json",
  schema_version: 1,
  ingest_semantics_version: 1,
  supported_targets: ["MacOSARM64", "LinuxARM64", "Portable"],
  pins: [
    {
      ...realized("base", "MacOSARM64", digestA, digestB),
      prefix_id: prefixId,
      provider_provenance: "mise@2027.01",
    },
    resolved("base", "Portable", digestC),
    resolved("tool", "MacOSARM64", digestD, ["base"]),
    unsupported("tool", "Portable"),
  ],
  mirrors: [
    mirror("CargoVendor", ".", digestE, digestF, ["MacOSARM64", "Portable"]),
    mirror("BunNodeModules", "packages/isomer", digest0, digestA, ["MacOSARM64"]),
  ],
};

const goldenParityLock = `{
  "$schema": "./packages/isomer/schemas/isomer-lock.v1.schema.json",
  "ingest_semantics_version": 1,
  "mirrors": [
    {
      "ecosystem": "CargoVendor",
      "manifest_digest": "${digestE}",
      "manifest_rel_path": ".",
      "supported_targets": [
        "MacOSARM64",
        "Portable"
      ],
      "tree_digest": "${digestF}"
    },
    {
      "ecosystem": "BunNodeModules",
      "manifest_digest": "${digest0}",
      "manifest_rel_path": "packages/isomer",
      "supported_targets": [
        "MacOSARM64"
      ],
      "tree_digest": "${digestA}"
    }
  ],
  "pins": [
    {
      "fetch_digest": "${digestA}",
      "prefix_id": "${prefixId}",
      "provider_provenance": "mise@2027.01",
      "requires": [],
      "slot": "base",
      "state": "Realized",
      "target": "MacOSARM64",
      "tree_digest": "${digestB}"
    },
    {
      "fetch_digest": "${digestC}",
      "requires": [],
      "slot": "base",
      "state": "Resolved",
      "target": "Portable"
    },
    {
      "fetch_digest": "${digestD}",
      "requires": [
        "base"
      ],
      "slot": "tool",
      "state": "Resolved",
      "target": "MacOSARM64"
    },
    {
      "requires": [],
      "slot": "tool",
      "state": "Unsupported",
      "target": "Portable"
    }
  ],
  "schema_version": 1,
  "supported_targets": [
    "MacOSARM64",
    "LinuxARM64",
    "Portable"
  ]
}
`;

const goldenPrefixMac = "7fc0fa4eda988b9f41733d85a9f44013";
const goldenPrefixPortable = "51e70edcd06ce58716dafb9f15deed8f";

const failureOf = <Value>(effect: Effect.Effect<Value, LockError>) =>
  Effect.gen(function* () {
    const failure = yield* Effect.flip(effect);
    expect(failure._tag).toBe("LockError");
    return failure;
  });

const decodeInvariantFailure = (lock: LockV1) =>
  failureOf(decodeLockCanonical(encodeLockCanonical(lock)));

describe("canonical encoding", () => {
  test("writes deterministic 2-space pretty JSON with sorted keys and trailing LF", () => {
    const text = encodeLockCanonical(minimal);
    expect(text).toBe(
      `{
  "ingest_semantics_version": 1,
  "mirrors": [],
  "pins": [
    {
      "fetch_digest": "${digestA}",
      "requires": [],
      "slot": "tool",
      "state": "Resolved",
      "target": "MacOSARM64"
    }
  ],
  "schema_version": 1,
  "supported_targets": [
    "MacOSARM64"
  ]
}
`,
    );
    expect(text.endsWith("\n")).toBe(true);
    expect(text.includes("\r")).toBe(false);
  });

  Testing.effect("round-trips pins, mirrors and omitted optional fields", () =>
    Effect.gen(function* () {
      const text = encodeLockCanonical(validLock);
      expect(text.endsWith("\n")).toBe(true);
      expect(text.startsWith('{\n  "ingest_semantics_version": 1,\n  "mirrors": [\n')).toBe(true);
      expect(text).not.toContain('"range"');
      expect(text).not.toContain('"shared"');
      expect(text).not.toContain('"solves"');
      const decoded = yield* decodeLockCanonical(text);
      expect(decoded).toEqual(validLock);
      expect(encodeLockCanonical(decoded)).toBe(text);
      const unsupportedPin = decoded.pins.find((entry) => entry.state === "Unsupported");
      expect(unsupportedPin).toBeDefined();
      if (unsupportedPin === undefined) return;
      expect(Object.keys(unsupportedPin).toSorted()).toEqual([
        "requires",
        "slot",
        "state",
        "target",
      ]);
      expect(Object.hasOwn(unsupportedPin, "fetch_digest")).toBe(false);
      expect(Object.hasOwn(unsupportedPin, "tree_digest")).toBe(false);
      expect(Object.hasOwn(unsupportedPin, "prefix_id")).toBe(false);
      const realizedPin = decoded.pins.find((entry) => entry.state === "Realized");
      expect(realizedPin).toBeDefined();
      if (realizedPin === undefined) return;
      expect(realizedPin.prefix_id).toBe(prefixId);
      expect(realizedPin.provider_provenance).toBe("mise@2026.12");
    }),
  );

  Testing.effect("rejects excess properties on the lock and pin records", () =>
    Effect.gen(function* () {
      const canonical = encodeLockCanonical(minimal);
      const lockWithSolves = canonical.replace(
        '  "schema_version": 1,\n',
        '  "schema_version": 1,\n  "solves": [],\n',
      );
      const lockFailure = yield* failureOf(decodeLockCanonical(lockWithSolves));
      expect(lockFailure.reason).toBe("InvalidSchema");

      const pinWithRange = canonical.replace(
        '      "slot": "tool",\n',
        '      "range": "^1.0.0",\n      "slot": "tool",\n',
      );
      const pinFailure = yield* failureOf(decodeLockCanonical(pinWithRange));
      expect(pinFailure.reason).toBe("InvalidSchema");
    }),
  );

  Testing.effect("rejects formatting drift, key reordering, duplicates and CRLF", () =>
    Effect.gen(function* () {
      const canonical = encodeLockCanonical(minimal);
      const drifted = [
        canonical.replace('\n  "mirrors"', '\n    "mirrors"'),
        canonical.replace(
          '  "ingest_semantics_version": 1,\n  "mirrors": [],\n',
          '  "mirrors": [],\n  "ingest_semantics_version": 1,\n',
        ),
        canonical.replace(
          '  "schema_version": 1,\n',
          '  "schema_version": 1,\n  "schema_version": 1,\n',
        ),
        canonical.replaceAll("\n", "\r\n"),
        canonical.slice(0, -1),
      ];
      for (const text of drifted) {
        const failure = yield* failureOf(decodeLockCanonical(text));
        expect(failure.reason).toBe("FormattingDrift");
      }
      const malformed = yield* failureOf(decodeLockCanonical("{"));
      expect(malformed.reason).toBe("InvalidSchema");
    }),
  );

  Testing.effect("encodes optional $schema first in canonical key order", () =>
    Effect.gen(function* () {
      const schema = "./packages/isomer/schemas/isomer-lock.v1.schema.json";
      const withSchema: LockV1 = { ...minimal, $schema: schema };
      const text = encodeLockCanonical(withSchema);
      expect(
        text.startsWith(`{\n  "$schema": "${schema}",\n  "ingest_semantics_version": 1,\n`),
      ).toBe(true);
      const decoded = yield* decodeLockCanonical(text);
      expect(decoded).toEqual(withSchema);
      expect(encodeLockCanonical(decoded)).toBe(text);
      const withoutSchema = encodeLockCanonical(minimal);
      expect(withoutSchema).not.toContain("$schema");
    }),
  );
});

describe("decoding invariants", () => {
  Testing.effect("accepts Realized, Resolved and Unsupported pins with matching digests", () =>
    Effect.gen(function* () {
      const decoded = yield* decodeLockCanonical(encodeLockCanonical(validLock));
      expect(decoded.pins.map((entry) => entry.state)).toEqual([
        "Realized",
        "Resolved",
        "Resolved",
        "Unsupported",
      ]);
      yield* validateLockInvariants(decoded);
    }),
  );

  Testing.effect("rejects state and digest mismatches and malformed digests", () =>
    Effect.gen(function* () {
      const invalidLocks: readonly LockV1[] = [
        lockWithPins([
          {
            slot: "a",
            target: "MacOSARM64",
            state: "Realized",
            fetch_digest: digestA,
            requires: [],
          },
        ]),
        lockWithPins([{ ...resolved("a", "MacOSARM64", digestA), tree_digest: digestB }]),
        lockWithPins([{ ...unsupported("a", "MacOSARM64"), fetch_digest: digestA }]),
        lockWithPins([{ ...unsupported("a", "MacOSARM64"), tree_digest: digestB }]),
        lockWithPins([{ ...unsupported("a", "MacOSARM64"), prefix_id: prefixId }]),
      ];
      for (const lock of invalidLocks) {
        const failure = yield* decodeInvariantFailure(lock);
        expect(failure.reason).toBe("InvalidInvariant");
      }
      const shortDigest = encodeLockCanonical(minimal).replace(digestA, "abcd");
      expect((yield* failureOf(decodeLockCanonical(shortDigest))).reason).toBe("InvalidSchema");
      const upperDigest = encodeLockCanonical(minimal).replace(digestA, digestA.toUpperCase());
      expect((yield* failureOf(decodeLockCanonical(upperDigest))).reason).toBe("InvalidSchema");
      for (const invalidPrefix of ["abc", prefixId.toUpperCase()]) {
        const lock = lockWithPins([
          { ...resolved("a", "MacOSARM64", digestA), prefix_id: invalidPrefix },
        ]);
        const failure = yield* failureOf(decodeLockCanonical(encodeLockCanonical(lock)));
        expect(failure.reason).toBe("InvalidSchema");
      }
    }),
  );

  Testing.effect("rejects unsorted, duplicated or incomplete requirements", () =>
    Effect.gen(function* () {
      const missing = yield* decodeInvariantFailure(
        lockWithPins([resolved("a", "MacOSARM64", digestA, ["missing"])]),
      );
      expect(missing.reason).toBe("InvalidInvariant");

      const unsorted = yield* decodeInvariantFailure(
        lockWithPins([
          resolved("a", "MacOSARM64", digestA, ["c", "b"]),
          resolved("b", "MacOSARM64", digestB),
          resolved("c", "MacOSARM64", digestC),
        ]),
      );
      expect(unsorted.reason).toBe("InvalidInvariant");

      const duplicated = yield* decodeInvariantFailure(
        lockWithPins([
          resolved("a", "MacOSARM64", digestA, ["b", "b"]),
          resolved("b", "MacOSARM64", digestB),
        ]),
      );
      expect(duplicated.reason).toBe("InvalidInvariant");

      const cycle = yield* decodeInvariantFailure(
        lockWithPins([
          resolved("a", "MacOSARM64", digestA, ["b"]),
          resolved("b", "MacOSARM64", digestB, ["a"]),
        ]),
      );
      expect(cycle.reason).toBe("InvalidInvariant");
      expect(cycle.detail).toContain("cycle");

      const portableFallback = lockWithPins([
        resolved("a", "MacOSARM64", digestA, ["b"]),
        resolved("b", "Portable", digestB),
      ]);
      const decoded = yield* decodeLockCanonical(encodeLockCanonical(portableFallback));
      expect(decoded.pins).toHaveLength(2);
    }),
  );

  Testing.effect("rejects a usable pin that requires an Unsupported pin", () =>
    Effect.gen(function* () {
      const usable = [
        realized("tool", "MacOSARM64", digestA, digestB, ["base"]),
        resolved("tool", "MacOSARM64", digestA, ["base"]),
      ];
      for (const tool of usable) {
        const failure = yield* decodeInvariantFailure(
          lockWithPins([unsupported("base", "MacOSARM64"), tool]),
        );
        expect(failure.reason).toBe("InvalidInvariant");
        expect(failure.detail).toContain("Unsupported pin base");
      }
      // The exact target wins over the Portable fallback, usable or not.
      const shadowed = yield* decodeInvariantFailure(
        lockWithPins([
          unsupported("base", "MacOSARM64"),
          resolved("base", "Portable", digestC),
          resolved("tool", "MacOSARM64", digestA, ["base"]),
        ]),
      );
      expect(shadowed.detail).toContain("Unsupported pin base");
      // An Unsupported pin may name what it would have needed.
      const idle = lockWithPins([
        unsupported("base", "MacOSARM64"),
        { ...unsupported("tool", "MacOSARM64"), requires: ["base"] },
      ]);
      expect((yield* decodeLockCanonical(encodeLockCanonical(idle))).pins).toHaveLength(2);
    }),
  );

  Testing.effect("rejects a pin for a target the lock does not support", () =>
    Effect.gen(function* () {
      const failure = yield* decodeInvariantFailure({
        ...minimal,
        pins: [resolved("tool", "LinuxX86_64", digestA)],
      });
      expect(failure.reason).toBe("InvalidInvariant");
      expect(failure.detail).toContain("does not support");
    }),
  );

  Testing.effect("rejects lone UTF-16 surrogates in provenance and mirror paths", () =>
    Effect.gen(function* () {
      const badProvenance = yield* decodeInvariantFailure({
        ...minimal,
        pins: [
          {
            ...resolved("tool", "MacOSARM64", digestA),
            provider_provenance: "bad-\uD800-surrogate",
          },
        ],
      });
      expect(badProvenance.reason).toBe("InvalidInvariant");
      expect(badProvenance.detail).toContain("surrogate");

      const badSchema = yield* decodeInvariantFailure({
        ...minimal,
        $schema: "bad-\uD800-schema",
      });
      expect(badSchema.reason).toBe("InvalidInvariant");
      expect(badSchema.detail).toContain("surrogate");

      const badMirror = yield* decodeInvariantFailure({
        ...minimal,
        mirrors: [
          mirror("CargoVendor", "packages/\uDC00/Cargo.toml", digestA, digestB, ["MacOSARM64"]),
        ],
      });
      expect(badMirror.reason).toBe("InvalidInvariant");
      expect(badMirror.detail).toContain("manifest_rel_path");
    }),
  );

  Testing.effect("rejects unsorted or duplicated pins, targets and mirrors", () =>
    Effect.gen(function* () {
      const unsortedPins = yield* decodeInvariantFailure(
        lockWithPins([resolved("b", "MacOSARM64", digestA), resolved("a", "MacOSARM64", digestB)]),
      );
      expect(unsortedPins.reason).toBe("InvalidInvariant");

      const duplicatePins = yield* decodeInvariantFailure(
        lockWithPins([resolved("a", "MacOSARM64", digestA), resolved("a", "MacOSARM64", digestB)]),
      );
      expect(duplicatePins.reason).toBe("InvalidInvariant");

      const wrongTargetRank = yield* decodeInvariantFailure(
        lockWithPins([resolved("a", "LinuxARM64", digestA), resolved("a", "MacOSARM64", digestB)]),
      );
      expect(wrongTargetRank.reason).toBe("InvalidInvariant");

      const orderedPins = lockWithPins([
        resolved("a", "MacOSARM64", digestA),
        resolved("a", "LinuxARM64", digestB),
      ]);
      const orderedText = encodeLockCanonical(orderedPins);
      const rightTargetRank = yield* decodeLockCanonical(orderedText);
      expect(rightTargetRank.pins).toHaveLength(2);

      const unsortedTargets = yield* decodeInvariantFailure({
        ...minimal,
        supported_targets: ["Portable", "MacOSARM64"],
      });
      expect(unsortedTargets.reason).toBe("InvalidInvariant");

      const duplicateTargets = yield* decodeInvariantFailure({
        ...minimal,
        supported_targets: ["MacOSARM64", "MacOSARM64"],
      });
      expect(duplicateTargets.reason).toBe("InvalidInvariant");

      const emptyTargets = yield* decodeInvariantFailure({ ...minimal, supported_targets: [] });
      expect(emptyTargets.reason).toBe("InvalidInvariant");

      const unsortedMirrors = yield* decodeInvariantFailure({
        ...minimal,
        mirrors: [
          mirror("BunNodeModules", "packages/meerkat", digestC, digestD, ["MacOSARM64"]),
          mirror("CargoVendor", ".", digestA, digestB, ["MacOSARM64"]),
        ],
      });
      expect(unsortedMirrors.reason).toBe("InvalidInvariant");

      const duplicateMirrors = yield* decodeInvariantFailure({
        ...minimal,
        mirrors: [
          mirror("CargoVendor", ".", digestA, digestB, ["MacOSARM64"]),
          mirror("CargoVendor", ".", digestC, digestD, ["MacOSARM64"]),
        ],
      });
      expect(duplicateMirrors.reason).toBe("InvalidInvariant");

      const badMirrorPath = yield* decodeInvariantFailure({
        ...minimal,
        mirrors: [mirror("CargoVendor", "../escape", digestA, digestB, ["MacOSARM64"])],
      });
      expect(badMirrorPath.reason).toBe("InvalidInvariant");

      const badMirrorTarget = yield* decodeInvariantFailure({
        ...minimal,
        mirrors: [mirror("CargoVendor", ".", digestA, digestB, ["LinuxARM64"])],
      });
      expect(badMirrorTarget.reason).toBe("InvalidInvariant");

      const unsortedMirrorTargets = yield* decodeInvariantFailure({
        ...minimal,
        supported_targets: ["MacOSARM64", "LinuxARM64"],
        mirrors: [mirror("CargoVendor", ".", digestA, digestB, ["LinuxARM64", "MacOSARM64"])],
      });
      expect(unsortedMirrorTargets.reason).toBe("InvalidInvariant");

      const emptyMirrorTargets = yield* decodeInvariantFailure({
        ...minimal,
        mirrors: [mirror("CargoVendor", ".", digestA, digestB, [])],
      });
      expect(emptyMirrorTargets.reason).toBe("InvalidInvariant");

      const samePathDifferentEcosystem = {
        ...minimal,
        mirrors: [
          mirror("CargoVendor", "packages/meerkat", digestC, digestD, ["MacOSARM64"]),
          mirror("BunNodeModules", "packages/meerkat", digestA, digestB, ["MacOSARM64"]),
        ],
      };
      const decoded = yield* decodeLockCanonical(encodeLockCanonical(samePathDifferentEcosystem));
      expect(decoded.mirrors).toHaveLength(2);
    }),
  );
});

describe("computePrefixId", () => {
  test("returns deterministic lowercase 32-hex SHA-256 domain-separated ids", () => {
    const canonicalInputs = "toolchain=blood-0.0.20\nplatform=MacOSARM64";
    const expected = new Bun.CryptoHasher("sha256")
      .update(`isomer.prefix/v1\0MacOSARM64\0${canonicalInputs}`)
      .digest("hex")
      .slice(0, 32);
    const id = computePrefixId("MacOSARM64", canonicalInputs);
    expect(id).toBe(expected);
    expect(id).toMatch(/^[0-9a-f]{32}$/u);
    expect(computePrefixId("MacOSARM64", canonicalInputs)).toBe(id);
    expect(computePrefixId("LinuxARM64", canonicalInputs)).not.toBe(id);
    expect(computePrefixId("MacOSARM64", `${canonicalInputs} `)).not.toBe(id);
    for (const target of ["MacOSARM64", "LinuxARM64", "LinuxX86_64", "Portable"] as const)
      expect(computePrefixId(target, canonicalInputs)).toMatch(/^[0-9a-f]{32}$/u);
  });
});

describe("golden vectors", () => {
  test("matches the cross-runtime canonical JSON vector", () => {
    expect(encodeLockCanonical(parityLock)).toBe(goldenParityLock);
  });
  test("matches the cross-runtime prefix id vectors", () => {
    expect(computePrefixId("MacOSARM64", "toolchain=blood-0.0.20\nplatform=MacOSARM64")).toBe(
      goldenPrefixMac,
    );
    expect(computePrefixId("Portable", "slot=base\ndigest=abc")).toBe(goldenPrefixPortable);
  });
  Testing.effect("round-trips the parity fixture", () =>
    Effect.gen(function* () {
      const decoded = yield* decodeLockCanonical(goldenParityLock);
      expect(decoded).toEqual(parityLock);
    }),
  );
});

describe("repository Isomer.lock", () => {
  Testing.effect("decodes and validates the canonical repository lock", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const text = yield* fs.readFileString(
        path.join(import.meta.dir, "..", "..", "..", "Isomer.lock"),
      );
      const decoded = yield* decodeLockCanonical(text);
      expect(decoded.$schema).toBe("./packages/isomer/schemas/isomer-lock.v1.schema.json");
      expect(decoded.supported_targets).toEqual([
        "MacOSARM64",
        "LinuxARM64",
        "LinuxX86_64",
        "Portable",
      ]);
      expect(decoded.pins.length).toBeGreaterThan(0);
      expect(decoded.mirrors.length).toBeGreaterThan(0);
      expect(encodeLockCanonical(decoded)).toBe(text);
    }),
  );
});

describe("checkLockAgreement", () => {
  const workspaceLock = lockWithPins([
    realized("alpha", "MacOSARM64", digestA, digestB),
    resolved("beta", "MacOSARM64", digestC),
  ]);
  const deviceLock = lockWithPins([
    { ...realized("alpha", "MacOSARM64", digestA, digestB), provider_provenance: "device" },
    resolved("beta", "MacOSARM64", digestC),
    resolved("gamma", "MacOSARM64", digestD),
  ]);

  Testing.effect("accepts shared slots with matching digests and device-only additions", () =>
    Effect.gen(function* () {
      yield* checkLockAgreement(workspaceLock, deviceLock, []);
      yield* checkLockAgreement(workspaceLock, deviceLock);
    }),
  );

  Testing.effect("rejects shared slots with differing digests unless overridden", () =>
    Effect.gen(function* () {
      const drifted = lockWithPins([
        realized("alpha", "MacOSARM64", digestD, digestB),
        resolved("beta", "MacOSARM64", digestC),
      ]);
      const failure = yield* failureOf(checkLockAgreement(workspaceLock, drifted, []));
      expect(failure.reason).toBe("LockDisagreement");
      expect(failure.detail).toContain("alpha/MacOSARM64");

      const treeDrift = lockWithPins([
        realized("alpha", "MacOSARM64", digestA, digestE),
        resolved("beta", "MacOSARM64", digestC),
      ]);
      const treeFailure = yield* failureOf(checkLockAgreement(workspaceLock, treeDrift, []));
      expect(treeFailure.reason).toBe("LockDisagreement");

      const stateDrift = lockWithPins([
        resolved("alpha", "MacOSARM64", digestA),
        resolved("beta", "MacOSARM64", digestC),
      ]);
      const stateFailure = yield* failureOf(checkLockAgreement(workspaceLock, stateDrift, []));
      expect(stateFailure.reason).toBe("LockDisagreement");

      yield* checkLockAgreement(workspaceLock, drifted, ["alpha"]);
      yield* checkLockAgreement(workspaceLock, treeDrift, ["alpha"]);
    }),
  );

  Testing.effect("rejects Portable fallback shadowing across shared targets", () =>
    Effect.gen(function* () {
      const portableDevice = lockWithPins([
        resolved("alpha", "Portable", digestD),
        resolved("beta", "MacOSARM64", digestC),
      ]);
      const deviceShadows = yield* failureOf(checkLockAgreement(workspaceLock, portableDevice, []));
      expect(deviceShadows.reason).toBe("LockDisagreement");
      expect(deviceShadows.detail).toContain("alpha/MacOSARM64");
      yield* checkLockAgreement(workspaceLock, portableDevice, ["alpha"]);

      const portableWorkspace = lockWithPins([
        resolved("alpha", "Portable", digestD),
        resolved("beta", "MacOSARM64", digestC),
      ]);
      const concreteDevice = lockWithPins([
        resolved("alpha", "MacOSARM64", digestA),
        resolved("beta", "MacOSARM64", digestC),
      ]);
      const workspaceShadows = yield* failureOf(
        checkLockAgreement(portableWorkspace, concreteDevice, []),
      );
      expect(workspaceShadows.reason).toBe("LockDisagreement");
      expect(workspaceShadows.detail).toContain("alpha/MacOSARM64");

      const matchingPortable = lockWithPins([
        resolved("alpha", "Portable", digestD),
        resolved("beta", "MacOSARM64", digestC),
      ]);
      yield* checkLockAgreement(
        lockWithPins([
          resolved("alpha", "MacOSARM64", digestD),
          resolved("beta", "MacOSARM64", digestC),
        ]),
        matchingPortable,
        [],
      );
    }),
  );

  Testing.effect("rejects prefix_id and requires drift unless overridden", () =>
    Effect.gen(function* () {
      const workspace = lockWithPins([
        {
          ...realized("alpha", "MacOSARM64", digestA, digestB, ["base"]),
          prefix_id: prefixId,
        },
        resolved("base", "MacOSARM64", digestC),
      ]);
      const devicePrefix = lockWithPins([
        {
          ...realized("alpha", "MacOSARM64", digestA, digestB, ["base"]),
          prefix_id: "f".repeat(32),
        },
        resolved("base", "MacOSARM64", digestC),
      ]);
      const prefixFailure = yield* failureOf(checkLockAgreement(workspace, devicePrefix, []));
      expect(prefixFailure.reason).toBe("LockDisagreement");
      expect(prefixFailure.detail).toContain("alpha/MacOSARM64");
      yield* checkLockAgreement(workspace, devicePrefix, ["alpha"]);

      const deviceRequires = lockWithPins([
        {
          ...realized("alpha", "MacOSARM64", digestA, digestB, []),
          prefix_id: prefixId,
        },
        resolved("base", "MacOSARM64", digestC),
      ]);
      const requiresFailure = yield* failureOf(checkLockAgreement(workspace, deviceRequires, []));
      expect(requiresFailure.reason).toBe("LockDisagreement");
      expect(requiresFailure.detail).toContain("alpha/MacOSARM64");
      yield* checkLockAgreement(workspace, deviceRequires, ["alpha"]);
    }),
  );

  Testing.effect("rejects invalid override slot names", () =>
    Effect.gen(function* () {
      const failure = yield* failureOf(
        checkLockAgreement(workspaceLock, deviceLock, ["bad\nslot"]),
      );
      expect(failure.reason).toBe("InvalidInvariant");
    }),
  );
});
