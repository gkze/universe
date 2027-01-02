/**
 * Verify the repository check catalog, exact changed-file selection,
 * closure-hashed evidence omissions and fail-closed full-gate reconciliation.
 */
// oxlint-disable eslint/max-lines -- Catalog fixtures, parity parsing and selection tests stay together.
import * as Checks from "#Checks";
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Option, Result, Schema } from "effect";
import { describe, expect, test } from "bun:test";
import { sha256Hex } from "#Digest";

// The 68 hk.pkl steps explicitly tracked as M8 blockers outside the
// change-selection catalog. They are not automatically widened when a file
// matches a modeled step: only unmatched files widen selection. Keeping the
// list explicit makes a new hk.pkl step fail parity until it is modeled or
// documented here.
const unmodeledHkSteps = {
  "always-run hygiene and editor checks": [
    "case-conflict",
    "destroyed-symlinks",
    "editorconfig",
    "large-files",
    "merge-conflict",
    "mixed-line-ending",
    "newlines",
    "private-key",
    "shebang-exec",
    "shebangs",
    "symlinks",
    "trailing-whitespace",
  ],
  "format, host, and configuration checks": [
    "distilled-vendor",
    "emmylua-check",
    "environment-d",
    "git-config",
    "mermaid",
    "mise-templates",
    "pkl-eval",
    "pkl-format",
    "plugin-vendor-sparkle",
    "plugin-vendor-zeron",
    "plugin-vendor-zoom",
    "rex-config-check",
    "rex-types",
    "rumdl-format",
    "shellcheck",
    "shfmt",
    "sq-runs",
    "ssh-config",
    "ssh-known-hosts",
    "tombi",
    "tombi-format",
    "ts-query-check",
    "ts-query-format",
    "yamlfmt",
    "yamllint",
    "zsh-syntax",
  ],
  "workspace codegen and maintenance gates": [
    "affected-lua",
    "bun-lockfile",
    "executor-check",
    "oxlint-effect-codegen",
    "repository-policy-grammars",
  ],
  "slow and specialized suites": [
    "assurance-autobrain-mutation",
    "assurance-coverage-check",
    "assurance-mutations",
    "blood-effect-fixture-lint",
    "blood-effect-integration",
    "cargo-test-sequoia-keystore-secure-enclave",
    "cargo-test-sq-secure-enclave",
    "clippy-sequoia-keystore-secure-enclave",
    "clippy-sq-secure-enclave",
    "jsonschema-lint",
    "jsonschema-metaschema",
    "kani-agent-route",
    "kani-sq-secure-enclave",
    "lua-test",
    "miri-sq-secure-enclave",
    "node-test",
    "nvim-test",
    "osv-scanner",
    "quint-backend_state",
    "quint-invocation",
    "quint-publication",
    "quint-save_blob",
    "quint-sparkle_trust",
    "rustfmt-sequoia-keystore-secure-enclave",
    "swift-test-build-volume",
  ],
} as const;
const excludedHkSteps = new Set<string>(Object.values(unmodeledHkSteps).flat());
const hkSteps = (source: string): ReadonlySet<string> => {
  const body = source.slice(source.indexOf("\nsteps {"), source.indexOf("\nhooks {"));
  const staticSteps = [...body.matchAll(/^\s*\["(?<name>[^"\\]+)"\]/gmu)].map(
    (match) => match.groups?.["name"] ?? "",
  );
  const contracts =
    /local contracts =\s*List\((?<body>[\s\S]*?)\n\s*\)\s*\n/u.exec(source)?.groups?.["body"] ?? "";
  const contractSteps = [...contracts.matchAll(/Pair\(\s*"(?<path>[^"]+)"/gu)].map(
    (match) => `quint-${match.groups?.["path"]?.split("/").at(-1) ?? ""}`,
  );
  const assurance =
    /for \(request in List\((?<requests>[^)]*)\)\)/u.exec(source)?.groups?.["requests"] ?? "";
  const assuranceSteps = [...assurance.matchAll(/"(?<request>[^"]+)"/gu)].map(
    (match) => `assurance-${match.groups?.["request"] ?? ""}`,
  );
  const vendor =
    /for \(\s*pair in\s*List\((?<pairs>[\s\S]*?)\)\s*\)\s*\{/u.exec(source)?.groups?.["pairs"] ??
    "";
  const vendorSteps = [...vendor.matchAll(/Pair\(\s*"[^"]+"\s*,\s*"(?<second>[^"]+)"/gu)].map(
    (match) => `plugin-vendor-${match.groups?.["second"] ?? ""}`,
  );
  return new Set([...staticSteps, ...contractSteps, ...assuranceSteps, ...vendorSteps]);
};

const configDigest = sha256Hex("hk-config-v1");
const exampleTs = "packages/isomer/src/Example.ts";
const alphaTs = "packages/isomer/src/Alpha.ts";
const betaTs = "packages/isomer/src/Beta.ts";
const sorted = (values: readonly string[]): readonly string[] => [...values].toSorted();
const ids = (text: string): readonly string[] => sorted(text.split(" "));
const toolDigests = new Map(
  Checks.checkCatalog.map((def) => [def.id, sha256Hex(`tool:${def.tool}`)] as const),
);
const contextFor = (files: readonly string[], contents = new Map<string, string>()) => ({
  fileDigests: new Map(
    files.map((file) => [file, sha256Hex(contents.get(file) ?? `content:${file}`)] as const),
  ),
  toolDigests,
  configDigest,
  inventoryComplete: true,
});
type Context = ReturnType<typeof contextFor>;
const contextOf = (entries: Readonly<Record<string, string>>): Context =>
  contextFor(Object.keys(entries), new Map(Object.entries(entries)));
const evidenceFor = (id: Checks.CheckId, files: readonly string[], ctx: Context) =>
  Option.getOrThrow(
    Checks.evidenceFor({
      check: id,
      changedFiles: files,
      fileDigests: ctx.fileDigests,
      toolDigests: ctx.toolDigests,
      configDigest: ctx.configDigest,
    }),
  );
const evidenceMapFor = (list: readonly Checks.CheckId[], files: readonly string[], ctx: Context) =>
  new Map(list.map((id) => [id, evidenceFor(id, files, ctx)] as const));
const selectionFor = (
  files: readonly string[],
  evidence: ReadonlyMap<Checks.CheckId, Checks.CheckEvidence> = new Map(),
  ctx: Context = contextFor(files),
) => Checks.selectChecks(files, { ...ctx, evidence });
const reconcile = Checks.reconcileWithFullGate;
const success = <Value>(result: Result.Result<Value, Checks.CheckError>): Value => {
  expect(Result.isSuccess(result)).toBe(true);
  return Result.getOrThrow(result);
};
const failure = (result: Result.Result<unknown, Checks.CheckError>): Checks.CheckError => {
  expect(Result.isFailure(result)).toBe(true);
  const error = Option.getOrThrow(Result.getFailure(result));
  expect(error._tag).toBe("CheckError");
  return error;
};
const expectSelection = (
  selection: Checks.CheckSelection,
  selected: readonly string[],
  omitted: readonly string[],
): void => {
  expect(sorted(selection.selectedUnits)).toEqual(sorted(selected));
  expect(sorted(selection.omittedByEvidence)).toEqual(sorted(omitted));
};
const expectClean = (rec: Checks.Reconciliation, reused: number, recomputed: number): void => {
  const sc = rec.scorecard;
  const actual = [rec.passed, sc.missedUnits, sc.wrongSkip, sc.recall, sc.precision];
  expect(actual).toEqual([true, 0, false, 1, 1]);
  const counts = [sc.reusedNodes, sc.omittedInvocations, sc.recomputedNodes];
  expect(counts).toEqual([reused, reused, recomputed]);
};
describe("catalog", () => {
  test("declares every repository gate as Schema-valid catalog entries", () => {
    const decoded = Schema.decodeUnknownResult(Checks.CheckCatalog)(Checks.checkCatalog);
    expect(Result.isSuccess(decoded)).toBe(true);
    expect(sorted(Checks.checkCatalog.map((def) => def.id))).toEqual(
      ids(
        "affected-bun agnix blood-check blood-lint blood-test bloodfmt bun-test cargo-deny cargo-test cargo-test-meerkat clippy clippy-meerkat codegen-integration gitleaks harper isomer-integration knip knip-production lean lychee lychee-local meerkat-effect oxfmt oxlint quint-computation quint-evaluation quint-intent quint-test quint-typecheck repository-policy rumdl rustfmt schema-codegen-check selene stylua swift-format swift-test swift-test-meerkat swiftlint tsrs-check typos v8r",
      ),
    );
    expect(Result.isFailure(Schema.decodeUnknownResult(Checks.CheckId)("unknown"))).toBe(true);
  });
  Testing.effect("catalog and .config/hk.pkl agree in both directions", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const source = yield* fs.readFileString(`${import.meta.dir}/../../../.config/hk.pkl`);
      const steps = hkSteps(source);
      const catalogIds = Checks.checkCatalog.map((def) => def.id);
      expect(catalogIds.filter((id) => !steps.has(id))).toEqual([]);
      const modeled = new Set<string>([...catalogIds, ...excludedHkSteps]);
      expect([...steps].filter((step) => !modeled.has(step)).toSorted()).toEqual([]);
      expect([...excludedHkSteps].filter((step) => !steps.has(step)).toSorted()).toEqual([]);
      expect(catalogIds.filter((id) => excludedHkSteps.has(id))).toEqual([]);
    }),
  );
});
const mappingTable = `
packages/isomer/src/lib.rs|cargo-test clippy gitleaks harper isomer-integration lychee-local quint-computation quint-evaluation quint-intent repository-policy rustfmt typos
packages/oxlint-effect/src/lib.rs|bun-test cargo-test clippy codegen-integration gitleaks harper isomer-integration lychee-local repository-policy rustfmt typos
packages/isomer/src/Example.ts|affected-bun bun-test gitleaks harper isomer-integration knip knip-production lychee-local oxfmt oxlint quint-computation quint-evaluation quint-intent repository-policy tsrs-check typos
packages/isomer/src/Example.json|gitleaks isomer-integration lychee-local oxfmt quint-computation quint-evaluation quint-intent repository-policy typos v8r
packages/isomer/src/Example.blood|blood-check blood-lint blood-test bloodfmt gitleaks isomer-integration lychee-local quint-computation quint-evaluation quint-intent repository-policy typos
packages/isomer/src/evaluation.qnt|gitleaks isomer-integration lychee-local quint-computation quint-evaluation quint-intent quint-test quint-typecheck repository-policy typos
packages/isomer/src/Reuse.lean|gitleaks isomer-integration lean lychee-local quint-computation quint-evaluation quint-intent repository-policy typos
docs/isomer.md|gitleaks lychee lychee-local repository-policy rumdl typos
packages/macos-tcc/Sources/Example.swift|cargo-test clippy gitleaks harper lychee-local repository-policy swift-format swift-test swiftlint typos
packages/meerkat/README.md|cargo-test-meerkat clippy-meerkat gitleaks lychee lychee-local repository-policy rumdl swift-test-meerkat typos
packages/schema-codegen/src/Pipeline.ts|affected-bun bun-test codegen-integration gitleaks harper knip knip-production lychee-local oxfmt oxlint repository-policy schema-codegen-check tsrs-check typos
`;
describe("selectChecks", () => {
  test("maps changed files to exact checks and widens unknown or global config files", () => {
    for (const line of mappingTable.trim().split("\n")) {
      const [file = "", expected = ""] = line.split("|");
      const selection = selectionFor([file]);
      expect(selection.widened).toBe(false);
      expect(sorted(selection.requiredUnits)).toEqual(ids(expected));
      expectSelection(selection, ids(expected), []);
    }
    const catalogIds = Checks.checkCatalog.map((def) => def.id);
    const widenFiles =
      ".config/hk.pkl .config/deny.toml mise.toml Cargo.toml AGENTS.md packages/isomer/package.json docs/unknown.txt";
    for (const file of widenFiles.split(" ")) {
      const ctx = contextFor([file]);
      const sel = selectionFor([file], evidenceMapFor(catalogIds, [file], ctx), ctx);
      expect([sel.widened, sel.reasons.length > 0]).toEqual([true, true]);
      expect(sorted(sel.requiredUnits)).toEqual(sorted(catalogIds));
      expectSelection(sel, catalogIds, []);
    }
  });
  test("omits checks only with verified evidence and reruns on missing, stale or malformed evidence", () => {
    const files = [exampleTs];
    const ctx = contextFor(files);
    const base = selectionFor(files);
    const verifiedIds = base.requiredUnits.slice(0, 2);
    const rest = base.requiredUnits.filter((id) => !verifiedIds.includes(id));
    expectSelection(
      selectionFor(files, evidenceMapFor(verifiedIds, files, ctx), ctx),
      rest,
      verifiedIds,
    );
    expectSelection(
      selectionFor(files, evidenceMapFor(base.requiredUnits, files, ctx), ctx),
      [],
      base.requiredUnits,
    );
    const unrelated = new Map([["lean" as const, evidenceFor("lean", files, ctx)]]);
    expectSelection(selectionFor(files, unrelated, ctx), base.requiredUnits, []);
    const foreign = ["packages/other/Change.rs"];
    for (const id of base.requiredUnits) {
      const others = base.requiredUnits.filter((other) => other !== id);
      const valid = evidenceFor(id, files, ctx);
      const missingMap = evidenceMapFor(base.requiredUnits, files, ctx);
      missingMap.delete(id);
      expectSelection(selectionFor(files, missingMap, ctx), [id], others);
      const staleCases: readonly Checks.CheckEvidence[] = [
        { ...valid, inputDigest: sha256Hex("stale input") },
        { ...valid, toolDigest: sha256Hex("stale tool") },
        { ...valid, policyDigest: sha256Hex("stale policy") },
        { ...valid, check: "lean" },
        evidenceFor(id, foreign, contextFor(foreign)),
        { ...valid, inputDigest: "not-a-digest" },
        { ...valid, passed: false },
      ];
      for (const stale of staleCases) {
        const map = evidenceMapFor(base.requiredUnits, files, ctx);
        map.set(id, stale);
        expectSelection(selectionFor(files, map, ctx), [id], others);
      }
    }
    expectSelection(selectionFor(files, new Map(), ctx), base.requiredUnits, []);
  });
  test("hashes each check's full matched file closure so underlying changes invalidate evidence", () => {
    const before = contextOf({ [alphaTs]: "a1", [betaTs]: "b1" });
    const base = selectionFor([alphaTs], new Map(), before);
    const evidence = evidenceMapFor(base.requiredUnits, [alphaTs], before);
    expectSelection(selectionFor([alphaTs], evidence, before), [], base.requiredUnits);
    for (const next of [
      contextOf({ [alphaTs]: "a2", [betaTs]: "b1" }),
      contextOf({ [alphaTs]: "a1", [betaTs]: "b2" }),
      contextOf({ [alphaTs]: "a1", [betaTs]: "b1", "packages/isomer/src/Gamma.ts": "g1" }),
      contextOf({ [alphaTs]: "a1" }),
    ])
      expectSelection(selectionFor([alphaTs], evidence, next), base.requiredUnits, []);

    const doc = "docs/notes.md";
    const withDoc = contextOf({ [alphaTs]: "a1", [doc]: "d1" });
    const docEv = evidenceMapFor(base.requiredUnits, [alphaTs], withDoc);
    const universal = ids("gitleaks lychee-local repository-policy typos");
    expectSelection(
      selectionFor([alphaTs], docEv, contextOf({ [alphaTs]: "a1", [doc]: "d2" })),
      universal,
      base.requiredUnits.filter((id) => !universal.includes(id)),
    );
  });
  test("defaults fail closed without evidence, content, tool, config or complete inventory", () => {
    const files = [exampleTs];
    const ctx = contextFor(files);
    const base = selectionFor(files);
    const evidence = evidenceMapFor(base.requiredUnits, files, ctx);
    const maps = { fileDigests: ctx.fileDigests, toolDigests: ctx.toolDigests };
    for (const sel of [
      Checks.selectChecks(files),
      Checks.selectChecks(files, ctx),
      Checks.selectChecks(files, { ...maps, fileDigests: new Map(), configDigest, evidence }),
      Checks.selectChecks(files, { ...maps, evidence }),
      Checks.selectChecks(files, { ...ctx, evidence, inventoryComplete: false }),
      Checks.selectChecks(files, {
        fileDigests: ctx.fileDigests,
        toolDigests: ctx.toolDigests,
        configDigest: ctx.configDigest,
        evidence,
      }),
    ])
      expectSelection(sel, base.requiredUnits, []);

    const [first] = base.requiredUnits;
    expect(first).toBeDefined();
    if (first !== undefined) {
      const reducedTools = new Map(ctx.toolDigests);
      reducedTools.delete(first);
      const missing = Checks.selectChecks(files, {
        ...maps,
        toolDigests: reducedTools,
        configDigest,
        evidence,
        inventoryComplete: true,
      });
      expectSelection(
        missing,
        [first],
        base.requiredUnits.filter((id) => id !== first),
      );
    }
  });
});
describe("reconcileWithFullGate", () => {
  test("passes when selected checks cover the full gate and accepts omissions backed by valid evidence", () => {
    const direct = selectionFor([exampleTs]);
    expectClean(success(reconcile(direct, direct.requiredUnits)), 0, direct.requiredUnits.length);
    const before = contextOf({ [alphaTs]: "a1", [betaTs]: "b1" });
    const base = selectionFor([alphaTs], new Map(), before);
    const verifiedIds = base.requiredUnits.slice(0, 2);
    const partial = evidenceMapFor(verifiedIds, [alphaTs], before);
    const omitted = selectionFor([alphaTs], partial, before);
    const full = evidenceMapFor(base.requiredUnits, [alphaTs], before);
    const complete = selectionFor([alphaTs], full, before);
    const recPartial = success(
      reconcile(omitted, base.requiredUnits, { ...before, evidence: partial }),
    );
    expectClean(recPartial, verifiedIds.length, omitted.selectedUnits.length);
    const recFull = success(reconcile(complete, base.requiredUnits, { ...before, evidence: full }));
    expectClean(recFull, base.requiredUnits.length, 0);
    const staleCtx = { ...contextOf({ [alphaTs]: "a1", [betaTs]: "b2" }), evidence: partial };
    for (const opts of [undefined, staleCtx]) {
      const failed = failure(reconcile(omitted, base.requiredUnits, opts));
      expect(failed.reason).toBe("MissedRequiredCheck");
      for (const id of verifiedIds) expect(failed.message).toContain(id);
    }
  });
  test("detects real misses, forged omissions and widened omissions even with evidence", () => {
    const ctx = contextFor([exampleTs]);
    const base = selectionFor([exampleTs], new Map(), ctx);
    const verifiedIds = base.requiredUnits.slice(0, 2);
    const evidence = evidenceMapFor([...verifiedIds, "rustfmt"], [exampleTs], ctx);
    const omitted = selectionFor([exampleTs], evidence, ctx);
    const opts = { ...ctx, evidence };
    const realMiss = failure(reconcile(omitted, [...base.requiredUnits, "rustfmt"], opts));
    expect(realMiss.reason).toBe("MissedRequiredCheck");
    expect(realMiss.message).toContain("rustfmt");
    for (const id of verifiedIds) expect(realMiss.message).not.toContain(id);

    const [forgedId] = omitted.selectedUnits;
    expect(forgedId).toBeDefined();
    if (forgedId !== undefined) {
      const forged: Checks.CheckSelection = {
        ...omitted,
        selectedUnits: omitted.selectedUnits.filter((id) => id !== forgedId),
        omittedByEvidence: [...omitted.omittedByEvidence, forgedId],
      };
      const failed = failure(reconcile(forged, base.requiredUnits, opts));
      expect(failed.reason).toBe("MissedRequiredCheck");
      expect(failed.message).toContain(forgedId);
    }
    const widened = failure(reconcile({ ...omitted, widened: true }, base.requiredUnits, opts));
    expect(widened.reason).toBe("MissedRequiredCheck");
  });
  test("injected missing evidence reruns affected checks and malformed inputs return CheckError", () => {
    const ctx = contextFor([exampleTs]);
    const base = selectionFor([exampleTs]);
    const [injectedId] = base.requiredUnits;
    expect(injectedId).toBeDefined();
    if (injectedId !== undefined) {
      const evidence = evidenceMapFor(base.requiredUnits, [exampleTs], ctx);
      evidence.delete(injectedId);
      const injected = selectionFor([exampleTs], evidence, ctx);
      expect(injected.selectedUnits).toEqual([injectedId]);
      const rec = success(reconcile(injected, base.requiredUnits, { ...ctx, evidence }));
      expectClean(rec, base.requiredUnits.length - 1, 1);
      expect(rec.scorecard.selectedUnits).toContain(injectedId);
      const completeEvidence = evidenceMapFor(base.requiredUnits, [exampleTs], ctx);
      const complete = selectionFor([exampleTs], completeEvidence, ctx);
      const partial = { ...ctx, evidence: completeEvidence, inventoryComplete: false };
      expect(failure(reconcile(complete, base.requiredUnits, partial)).reason).toBe(
        "MissedRequiredCheck",
      );
    }
    // @ts-expect-error Exercise an unknown check id from an untyped caller.
    expect(failure(reconcile(base, ["not-a-check"])).reason).toBe("InvalidInput");
    const bad = { ...base, omittedByEvidence: ["not-a-check"] };
    // @ts-expect-error Exercise an unknown omitted check id from an untyped caller.
    expect(failure(reconcile(bad, base.requiredUnits)).reason).toBe("InvalidInput");
  });
});
