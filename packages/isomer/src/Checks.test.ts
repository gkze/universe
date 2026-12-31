/**
 * Verify the repository check catalog, exact changed-file selection,
 * evidence-gated omissions and fail-closed full-gate reconciliation. Missing
 * or stale evidence must always force the affected checks to run.
 */
import * as Checks from "#Checks";
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Option, Result, Schema } from "effect";
import { describe, expect, test } from "bun:test";
import { sha256Hex } from "#Digest";

const configDigest = sha256Hex("hk-config-v1");
const sorted = (values: readonly string[]): readonly string[] => [...values].toSorted();
const ids = (text: string): readonly string[] => sorted(text.split(" "));
type Context = {
  readonly fileDigests: ReadonlyMap<string, string>;
  readonly toolDigests: ReadonlyMap<Checks.CheckId, string>;
  readonly configDigest: string;
};
const contextFor = (
  files: readonly string[],
  contents: ReadonlyMap<string, string> = new Map(),
): Context => ({
  fileDigests: new Map<string, string>(
    files.map((file) => [file, sha256Hex(contents.get(file) ?? `content:${file}`)] as const),
  ),
  toolDigests: new Map<Checks.CheckId, string>(
    Checks.checkCatalog.map(
      (definition) => [definition.id, sha256Hex(`tool:${definition.tool}`)] as const,
    ),
  ),
  configDigest,
});
const evidenceFor = (
  id: Checks.CheckId,
  files: readonly string[],
  context: Context,
): Checks.CheckEvidence =>
  Option.getOrThrow(
    Checks.evidenceFor({
      check: id,
      changedFiles: files,
      fileDigests: context.fileDigests,
      toolDigests: context.toolDigests,
      configDigest: context.configDigest,
    }),
  );
const evidenceMapFor = (
  idsToBuild: readonly Checks.CheckId[],
  files: readonly string[],
  context: Context,
): Map<Checks.CheckId, Checks.CheckEvidence> =>
  new Map(idsToBuild.map((id) => [id, evidenceFor(id, files, context)] as const));
const selectionFor = (
  files: readonly string[],
  evidence: ReadonlyMap<Checks.CheckId, Checks.CheckEvidence> = new Map(),
  context: Context = contextFor(files),
): Checks.CheckSelection => Checks.selectChecks(files, { ...context, evidence });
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
describe("catalog", () => {
  test("declares every repository gate as Schema-valid catalog entries", () => {
    const decoded = Schema.decodeUnknownResult(Checks.CheckCatalog)(Checks.checkCatalog);
    expect(Result.isSuccess(decoded)).toBe(true);
    expect(sorted(Checks.checkCatalog.map((definition) => definition.id))).toEqual(
      ids(
        "rustfmt clippy cargo-test cargo-deny oxfmt oxlint tsrs-check bun-test isomer-integration knip knip-production affected-bun v8r agnix harper typos gitleaks stylua selene bloodfmt blood-check blood-lint blood-test quint-typecheck quint-test quint-evaluation quint-computation quint-intent lean rumdl lychee-local lychee repository-policy swift-format swiftlint swift-test",
      ),
    );
    expect(Result.isFailure(Schema.decodeUnknownResult(Checks.CheckId)("unknown"))).toBe(true);
  });
  Testing.effect("every modeled check exists as a step in .config/hk.pkl", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const source = yield* fs.readFileString(`${import.meta.dir}/../../../.config/hk.pkl`);
      const steps = new Set([
        ...[...source.matchAll(/\["(?<name>[^"]+)"\]/gu)].flatMap(
          (match) => match.groups?.["name"] ?? [],
        ),
        ...[...source.matchAll(/Pair\(\s*"(?<path>[^"]+)"\s*,/gu)].flatMap((match) => {
          const name = match.groups?.["path"]?.split("/").at(-1);
          return name === undefined ? [] : [`quint-${name}`];
        }),
      ]);
      for (const definition of Checks.checkCatalog) {
        expect(steps.has(definition.id)).toBe(true);
      }
    }),
  );
});
const mappingTable = `
packages/isomer/src/lib.rs|cargo-test clippy gitleaks harper isomer-integration lychee-local quint-computation quint-evaluation quint-intent repository-policy rustfmt typos
packages/oxlint-effect/src/lib.rs|bun-test cargo-test clippy gitleaks harper isomer-integration lychee-local repository-policy rustfmt typos
packages/isomer/src/Example.ts|affected-bun bun-test gitleaks harper isomer-integration knip knip-production lychee-local oxfmt oxlint quint-computation quint-evaluation quint-intent repository-policy tsrs-check typos
packages/isomer/src/Example.json|gitleaks isomer-integration lychee-local oxfmt quint-computation quint-evaluation quint-intent repository-policy typos v8r
packages/isomer/src/Example.blood|blood-check blood-lint blood-test bloodfmt gitleaks isomer-integration lychee-local quint-computation quint-evaluation quint-intent repository-policy typos
packages/isomer/src/evaluation.qnt|gitleaks isomer-integration lychee-local quint-computation quint-evaluation quint-intent quint-test quint-typecheck repository-policy typos
packages/isomer/src/Reuse.lean|gitleaks isomer-integration lean lychee-local quint-computation quint-evaluation quint-intent repository-policy typos
docs/isomer.md|gitleaks lychee lychee-local repository-policy rumdl typos
packages/macos-tcc/Sources/Example.swift|cargo-test clippy gitleaks harper lychee-local repository-policy swift-format swift-test swiftlint typos
`;
describe("selectChecks", () => {
  test("maps changed Rust, TypeScript, Blood, Quint, Lean, Markdown and Swift files to exact checks", () => {
    for (const line of mappingTable.trim().split("\n")) {
      const [file = "", expected = ""] = line.split("|");
      const selection = selectionFor([file]);
      expect(selection.widened).toBe(false);
      expect(sorted(selection.requiredUnits)).toEqual(ids(expected));
      expect(sorted(selection.selectedUnits)).toEqual(ids(expected));
      expect(selection.omittedByEvidence).toEqual([]);
    }
  });
  test("widens unknown files and global configuration to every check despite evidence", () => {
    const catalogIds = Checks.checkCatalog.map((definition) => definition.id);
    const all = sorted(catalogIds);
    const files =
      ".config/hk.pkl .config/deny.toml mise.toml Cargo.toml AGENTS.md packages/isomer/package.json docs/unknown.txt";
    for (const file of files.split(" ")) {
      const context = contextFor([file]);
      const evidence = evidenceMapFor(catalogIds, [file], context);
      const selection = selectionFor([file], evidence, context);
      expect(selection.widened).toBe(true);
      expect(sorted(selection.requiredUnits)).toEqual(all);
      expect(sorted(selection.selectedUnits)).toEqual(all);
      expect(selection.omittedByEvidence).toEqual([]);
      expect(selection.reasons.length).toBeGreaterThan(0);
    }
  });
  test("omits a check only when complete verified evidence matches input, tool and policy digests", () => {
    const files = ["packages/isomer/src/Example.ts"];
    const context = contextFor(files);
    const base = selectionFor(files);
    const required = sorted(base.requiredUnits);
    expect(required.length).toBeGreaterThan(0);
    expect(sorted(base.selectedUnits)).toEqual(required);
    const verifiedIds = base.requiredUnits.slice(0, 2);
    const partial = selectionFor(files, evidenceMapFor(verifiedIds, files, context), context);
    expect(sorted(partial.omittedByEvidence)).toEqual(sorted(verifiedIds));
    expect(sorted(partial.selectedUnits)).toEqual(
      sorted(base.requiredUnits.filter((id) => !verifiedIds.includes(id))),
    );
    const complete = selectionFor(
      files,
      evidenceMapFor(base.requiredUnits, files, context),
      context,
    );
    expect(sorted(complete.omittedByEvidence)).toEqual(required);
    expect(complete.selectedUnits).toEqual([]);
    const unrelated = new Map<Checks.CheckId, Checks.CheckEvidence>([
      ["lean", evidenceFor("lean", files, context)],
    ]);
    const unrelatedSelection = selectionFor(files, unrelated, context);
    expect(unrelatedSelection.omittedByEvidence).toEqual([]);
    expect(sorted(unrelatedSelection.selectedUnits)).toEqual(required);
  });
  test("missing, stale, malformed or failed evidence forces every affected check to run", () => {
    const files = ["packages/isomer/src/Example.ts"];
    const context = contextFor(files);
    const base = selectionFor(files);
    for (const id of base.requiredUnits) {
      const others = sorted(base.requiredUnits.filter((other) => other !== id));
      const valid = evidenceFor(id, files, context);
      const missingMap = evidenceMapFor(base.requiredUnits, files, context);
      missingMap.delete(id);
      const missing = selectionFor(files, missingMap, context);
      expect(sorted(missing.selectedUnits)).toEqual([id]);
      expect(sorted(missing.omittedByEvidence)).toEqual(others);
      const foreignFiles = ["packages/other/Change.rs"];
      const staleCases: readonly (readonly [string, Checks.CheckEvidence])[] = [
        ["input digest", { ...valid, inputDigest: sha256Hex("stale input") }],
        ["tool digest", { ...valid, toolDigest: sha256Hex("stale tool") }],
        ["policy digest", { ...valid, policyDigest: sha256Hex("stale policy") }],
        ["check binding", { ...valid, check: "lean" }],
        ["foreign input set", evidenceFor(id, foreignFiles, contextFor(foreignFiles))],
        ["malformed digest", { ...valid, inputDigest: "not-a-digest" }],
        ["failed run", { ...valid, passed: false }],
      ];
      for (const [_label, stale] of staleCases) {
        const staleMap = evidenceMapFor(base.requiredUnits, files, context);
        staleMap.set(id, stale);
        const selection = selectionFor(files, staleMap, context);
        expect(sorted(selection.selectedUnits)).toEqual([id]);
        expect(sorted(selection.omittedByEvidence)).toEqual(others);
      }
    }
    const empty = selectionFor(files, new Map(), context);
    expect(sorted(empty.selectedUnits)).toEqual(sorted(base.requiredUnits));
  });
  test("changing file content under the same filename invalidates cached evidence", () => {
    const file = "packages/isomer/src/Example.ts";
    const files = [file];
    const before = contextFor(files, new Map([[file, "version one"]]));
    const base = selectionFor(files, new Map(), before);
    const evidence = evidenceMapFor(base.requiredUnits, files, before);
    const cached = selectionFor(files, evidence, before);
    expect(cached.selectedUnits).toEqual([]);
    expect(sorted(cached.omittedByEvidence)).toEqual(sorted(base.requiredUnits));
    const after = contextFor(files, new Map([[file, "version two"]]));
    expect(after.fileDigests.get(file)).not.toBe(before.fileDigests.get(file));
    const invalidated = selectionFor(files, evidence, after);
    expect(sorted(invalidated.requiredUnits)).toEqual(sorted(base.requiredUnits));
    expect(sorted(invalidated.selectedUnits)).toEqual(sorted(base.requiredUnits));
    expect(invalidated.omittedByEvidence).toEqual([]);
  });
  test("defaults fail closed without evidence, content, tool or config digests", () => {
    const files = ["packages/isomer/src/Example.ts"];
    const context = contextFor(files);
    const base = selectionFor(files);
    const required = sorted(base.requiredUnits);
    const evidence = evidenceMapFor(base.requiredUnits, files, context);
    const maps = { fileDigests: context.fileDigests, toolDigests: context.toolDigests };
    const selections = [
      Checks.selectChecks(files),
      Checks.selectChecks(files, context),
      Checks.selectChecks(files, { ...maps, fileDigests: new Map(), configDigest, evidence }),
      Checks.selectChecks(files, { ...maps, evidence }),
    ];
    for (const selection of selections) {
      expect(sorted(selection.selectedUnits)).toEqual(required);
      expect(selection.omittedByEvidence).toEqual([]);
    }
    const [first] = base.requiredUnits;
    expect(first).toBeDefined();
    if (first !== undefined) {
      const toolDigests = new Map(context.toolDigests);
      toolDigests.delete(first);
      const missingTool = Checks.selectChecks(files, {
        ...maps,
        toolDigests,
        configDigest,
        evidence,
      });
      expect(sorted(missingTool.selectedUnits)).toEqual([first]);
      expect(sorted(missingTool.omittedByEvidence)).toEqual(required.filter((id) => id !== first));
    }
  });
});
describe("reconcileWithFullGate", () => {
  test("passes when selected checks cover the independent full gate", () => {
    const selection = selectionFor(["packages/isomer/src/Example.ts"]);
    const reconciled = success(Checks.reconcileWithFullGate(selection, selection.requiredUnits));
    expect(reconciled.passed).toBe(true);
    expect(reconciled.scorecard.missedUnits).toBe(0);
    expect(reconciled.scorecard.wrongSkip).toBe(false);
    expect(reconciled.scorecard.recall).toBe(1);
    expect(reconciled.scorecard.precision).toBe(1);
  });
  test("fails closed when valid evidence omits a check the full gate still requires", () => {
    const files = ["packages/isomer/src/Example.ts"];
    const context = contextFor(files);
    const selection = selectionFor(files);
    const verifiedIds = selection.requiredUnits.slice(0, 2);
    const omitted = selectionFor(files, evidenceMapFor(verifiedIds, files, context), context);
    const failed = failure(Checks.reconcileWithFullGate(omitted, selection.requiredUnits));
    expect(failed.reason).toBe("MissedRequiredCheck");
    expect(failed.message).toContain("2");
    for (const id of verifiedIds) {
      expect(failed.message).toContain(id);
    }
    const agreed = success(Checks.reconcileWithFullGate(omitted, omitted.selectedUnits));
    expect(agreed.passed).toBe(true);
    expect(agreed.scorecard.missedUnits).toBe(0);
    expect(agreed.scorecard.wrongSkip).toBe(false);
  });
  test("injected missing evidence makes the affected checks run and still reconcile", () => {
    const files = ["packages/isomer/src/Example.ts"];
    const context = contextFor(files);
    const selection = selectionFor(files);
    const injectedIds = selection.requiredUnits.slice(0, 1);
    const evidence = evidenceMapFor(selection.requiredUnits, files, context);
    for (const id of injectedIds) {
      evidence.delete(id);
    }
    const injected = selectionFor(files, evidence, context);
    expect(sorted(injected.selectedUnits)).toEqual(sorted(injectedIds));
    const reconciled = success(Checks.reconcileWithFullGate(injected, injectedIds));
    expect(reconciled.passed).toBe(true);
    expect(reconciled.scorecard.missedUnits).toBe(0);
    expect(reconciled.scorecard.wrongSkip).toBe(false);
    for (const id of injectedIds) {
      expect(reconciled.scorecard.selectedUnits).toContain(id);
    }
  });
  test("rejects malformed reconciliation inputs with CheckError", () => {
    const selection = selectionFor(["packages/isomer/src/Example.ts"]);
    // @ts-expect-error Exercise an unknown check id from an untyped caller.
    const invalidRequired = failure(Checks.reconcileWithFullGate(selection, ["not-a-check"]));
    expect(invalidRequired.reason).toBe("InvalidInput");
  });
});
