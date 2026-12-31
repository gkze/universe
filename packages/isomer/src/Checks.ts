/**
 * Model Universe's repository gates as a declarative Schema catalog. Map
 * changed files to required checks, omit a check only with complete verified
 * evidence, and reconcile the selection with an independent full gate.
 */
import * as Scorecard from "#Scorecard";
import { Data, Option, Result, Schema } from "effect";
import { Digest, compareCodeUnits, sha256Hex } from "#Digest";

type CatalogRow = readonly [string, readonly string[]];
const rust = ["**/*.rs", "**/Cargo.toml", "Cargo.lock"];
const ts = ["**/*.ts", "**/*.tsx"];
const script = [...ts, "**/*.js", "**/*.mjs", "**/*.cjs"];
const markdown = ["**/*.md"];
const blood = ["**/*.blood"];
const quint = ["**/*.qnt"];
const swift = ["**/*.swift"];
const lua = ["**/*.lua"];
const allFiles = ["**/*"];
const knipPatterns = ["**/*.ts", "**/*.tsx", "**/*.js", "**/package.json", ".config/knip.json"];
const isomerIntegrationGlobs =
  "packages/{blood-effect,isomer,oxlint-effect}/** packages/meerkat/{Isomer.ts,LICENSE,Package.swift,package.json,tsconfig.json} packages/meerkat/src/{Isomer.integration,SwiftExecutables}.ts packages/*/Isomer.ts packages/*/mise.toml apps/cli-universe/src/IsomerComposition.integration.ts apps/device-*/** apps/user-*/** .oxlintrc.json package.lock Cargo.toml Cargo.lock mise.toml tsconfig.json bun.lock workspace.blood mise.lock";
const harperPatterns =
  "**/*.ts **/*.tsx **/*.js **/*.rs **/*.swift **/*.lua **/*.toml **/*.sh".split(" ");
const bloodTestGlobs =
  "**/*.blood package.lock mise.toml packages/antfly/mise.toml packages/autobrain/mise.toml";
// Mirrors the gate definitions in .config/hk.pkl: tools and input globs.
const catalogRows = {
  rustfmt: ["rustfmt", ["**/*.rs"]],
  clippy: ["cargo-clippy", [...rust, ".config/clippy.toml", ...swift]],
  "cargo-test": ["cargo", [...rust, ...swift]],
  "cargo-deny": ["cargo-deny", ["**/Cargo.toml", "**/Cargo.lock", ".config/deny.toml"]],
  oxfmt: ["oxfmt", [...script, "**/*.json", "**/*.jsonc"]],
  oxlint: ["oxlint", script],
  "tsrs-check": ["tsrs", ts],
  "bun-test": ["bun", [...ts, "packages/oxlint-effect/src/**/*.rs"]],
  "isomer-integration": ["mise", isomerIntegrationGlobs.split(" ")],
  knip: ["knip", knipPatterns],
  "knip-production": ["knip", knipPatterns],
  "affected-bun": ["bun", ["packages/*/src/**/*.ts", "apps/*/src/**/*.ts"]],
  v8r: ["v8r", ["**/*.json", "**/*.jsonc", "**/*.json5", "**/*.yml", "**/*.yaml"]],
  agnix: ["agnix", ["**/SKILL.md", "packages/skills/files/skills/**/*.md"]],
  harper: ["harper-cli", harperPatterns],
  typos: ["typos", allFiles],
  gitleaks: ["gitleaks", allFiles],
  stylua: ["stylua", lua],
  selene: ["selene", lua],
  bloodfmt: ["bloodfmt", blood],
  "blood-check": ["blood", [...blood, "package.lock"]],
  "blood-lint": ["blood", ["packages/*/src/**/*.blood"]],
  "blood-test": ["blood", bloodTestGlobs.split(" ")],
  "quint-typecheck": ["quint", quint],
  "quint-test": ["quint", quint],
  "quint-evaluation": ["quint", ["packages/isomer/**", "mise.lock"]],
  "quint-computation": ["quint", ["packages/isomer/**", "mise.lock"]],
  "quint-intent": ["quint", ["packages/isomer/**", "mise.lock"]],
  lean: ["lean", ["**/*.lean"]],
  rumdl: ["rumdl", markdown],
  "lychee-local": ["lychee", allFiles],
  lychee: ["lychee", markdown],
  "repository-policy": ["universe", allFiles],
  "swift-format": ["swift-format", swift],
  swiftlint: ["swiftlint", swift],
  "swift-test": [
    "swift",
    ["packages/macos-tcc/**/*.swift", "packages/sequoia-secure-enclave/**/*.swift"],
  ],
} as const satisfies Record<string, CatalogRow>;
export type CheckId = keyof typeof catalogRows;
const checkIds = Object.keys(catalogRows).filter((key): key is CheckId =>
  Object.hasOwn(catalogRows, key),
);
export const CheckId = Schema.Literals(checkIds);
export const CheckDefinition = Schema.Struct({
  id: CheckId,
  tool: Schema.String,
  patterns: Schema.Array(Schema.String),
});
export type CheckDefinition = typeof CheckDefinition.Type;
export const CheckCatalog = Schema.Array(CheckDefinition);
const definitionFor = (id: CheckId): CheckDefinition => {
  const [tool, patterns] = catalogRows[id];
  return { id, tool, patterns: [...patterns] };
};
export const checkCatalog: readonly CheckDefinition[] = checkIds.map((id) => definitionFor(id));
export const CheckEvidence = Schema.Struct({
  check: CheckId,
  inputDigest: Digest,
  toolDigest: Digest,
  policyDigest: Digest,
  passed: Schema.Boolean,
});
export type CheckEvidence = typeof CheckEvidence.Type;
export type CheckSelection = {
  readonly changedFiles: readonly string[];
  readonly requiredUnits: readonly CheckId[];
  readonly selectedUnits: readonly CheckId[];
  readonly omittedByEvidence: readonly CheckId[];
  readonly widened: boolean;
  readonly reasons: readonly string[];
};
export type CheckErrorReason =
  | "InvalidInput"
  | "InvalidScorecard"
  | "MissedRequiredCheck"
  | "WrongSkip";
export class CheckError extends Data.TaggedError("CheckError")<{
  readonly reason: CheckErrorReason;
  readonly message: string;
}> {}
export type Reconciliation = {
  readonly scorecard: Scorecard.ReuseScorecard;
  readonly passed: boolean;
};
const matchesCheck = (definition: CheckDefinition, file: string): boolean =>
  definition.patterns.some((pattern) => new Bun.Glob(pattern).match(file));
const globalConfigs =
  "AGENTS.md Cargo.lock Cargo.toml bun.lock mise.lock mise.toml package.json package.lock tsconfig.json workspace.blood .oxlintrc.json";
const globalConfigNames = new Set(globalConfigs.split(" "));
const basename = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
const isGlobalConfig = (path: string): boolean =>
  path.startsWith(".config/") || globalConfigNames.has(basename(path));
const isUniversal = (definition: CheckDefinition): boolean =>
  definition.patterns.every((pattern) => pattern === "**/*");
const isRecognizedFile = (file: string): boolean =>
  checkIds.some((id) => !isUniversal(definitionFor(id)) && matchesCheck(definitionFor(id), file));
const uniqueSorted = (files: readonly string[]): readonly string[] =>
  [...new Set(files)].toSorted(compareCodeUnits);
const matchedFiles = (definition: CheckDefinition, files: readonly string[]): readonly string[] =>
  uniqueSorted(files.filter((file) => matchesCheck(definition, file)));
export const contentInputDigest = (
  files: readonly string[],
  fileDigests: ReadonlyMap<string, Digest>,
): Option.Option<Digest> => {
  const sorted = uniqueSorted(files);
  const contents = sorted.map((file) => fileDigests.get(file));
  if (contents.some((content) => content === undefined)) {
    return Option.none();
  }
  const pairs = sorted.map((file, index) => `${file}:${contents[index] ?? ""}`);
  return Option.some(sha256Hex(JSON.stringify(pairs)));
};
const policyDigestFor = (definition: CheckDefinition, configDigest: Digest): Digest =>
  sha256Hex(JSON.stringify({ definition, configDigest }));
export type EvidenceRequest = {
  readonly check: CheckId;
  readonly changedFiles: readonly string[];
  readonly fileDigests: ReadonlyMap<string, Digest>;
  readonly toolDigests: ReadonlyMap<CheckId, Digest>;
  readonly configDigest: Digest;
  readonly passed?: boolean;
};
export const evidenceFor = (request: EvidenceRequest): Option.Option<CheckEvidence> => {
  const definition = definitionFor(request.check);
  const input = contentInputDigest(
    matchedFiles(definition, request.changedFiles),
    request.fileDigests,
  );
  const tool = request.toolDigests.get(request.check);
  return Option.isNone(input) || tool === undefined
    ? Option.none()
    : Option.some({
        check: request.check,
        inputDigest: input.value,
        toolDigest: tool,
        policyDigest: policyDigestFor(definition, request.configDigest),
        passed: request.passed ?? true,
      });
};
type EvidenceContext = {
  readonly files: readonly string[];
  readonly fileDigests: ReadonlyMap<string, Digest>;
  readonly toolDigests: ReadonlyMap<CheckId, Digest>;
  readonly configDigest: Digest | undefined;
  readonly evidence: ReadonlyMap<CheckId, CheckEvidence>;
};
const decodeEvidence = Schema.decodeUnknownResult(CheckEvidence);
const verifiedEvidence = (
  id: CheckId,
  context: EvidenceContext,
  candidate: CheckEvidence | undefined,
): boolean => {
  const definition = definitionFor(id);
  const input = contentInputDigest(matchedFiles(definition, context.files), context.fileDigests);
  const tool = context.toolDigests.get(id);
  const policy =
    context.configDigest === undefined
      ? undefined
      : policyDigestFor(definition, context.configDigest);
  const decoded = candidate === undefined ? undefined : decodeEvidence(candidate);
  return (
    Option.isSome(input) &&
    tool !== undefined &&
    policy !== undefined &&
    decoded !== undefined &&
    Result.isSuccess(decoded) &&
    decoded.success.passed &&
    decoded.success.check === id &&
    decoded.success.inputDigest === input.value &&
    decoded.success.toolDigest === tool &&
    decoded.success.policyDigest === policy
  );
};
const wideningReasons = (files: readonly string[]): readonly string[] =>
  files.flatMap((file) => {
    if (isGlobalConfig(file)) {
      return [`Global configuration changed: ${file}`];
    }
    return isRecognizedFile(file) ? [] : [`Unknown file inputs widened selection: ${file}`];
  });
const requiredChecks = (files: readonly string[]): readonly CheckId[] =>
  checkIds.filter((id) => files.some((file) => matchesCheck(definitionFor(id), file)));
const classifyChecks = (
  files: readonly string[],
  context: EvidenceContext,
): Pick<CheckSelection, "selectedUnits" | "omittedByEvidence"> => {
  const selectedUnits: CheckId[] = [];
  const omittedByEvidence: CheckId[] = [];
  for (const id of requiredChecks(files)) {
    const candidate = context.evidence.get(id);
    const target = verifiedEvidence(id, context, candidate) ? omittedByEvidence : selectedUnits;
    target.push(id);
  }
  return { selectedUnits, omittedByEvidence };
};
export type CheckSelectionOptions = {
  readonly fileDigests?: ReadonlyMap<string, Digest>;
  readonly toolDigests?: ReadonlyMap<CheckId, Digest>;
  readonly configDigest?: Digest;
  readonly evidence?: ReadonlyMap<CheckId, CheckEvidence>;
};
const effectiveContext = (
  files: readonly string[],
  options: CheckSelectionOptions,
): EvidenceContext => ({
  files,
  fileDigests: options.fileDigests ?? new Map<string, Digest>(),
  toolDigests: options.toolDigests ?? new Map<CheckId, Digest>(),
  configDigest: options.configDigest,
  evidence: options.evidence ?? new Map<CheckId, CheckEvidence>(),
});
export const selectChecks = (
  changedFiles: readonly string[],
  options: CheckSelectionOptions = {},
): CheckSelection => {
  const files = uniqueSorted(changedFiles);
  const reasons = wideningReasons(files);
  if (reasons.length > 0) {
    const all = { requiredUnits: checkIds, selectedUnits: checkIds, omittedByEvidence: [] };
    return { changedFiles: files, ...all, widened: true, reasons };
  }
  const requiredUnits = requiredChecks(files);
  const classified = classifyChecks(files, effectiveContext(files, options));
  return { changedFiles: files, requiredUnits, ...classified, widened: false, reasons: [] };
};
const decodeRequired = Schema.decodeUnknownResult(Schema.Array(CheckId));
const gateError = (reason: CheckErrorReason, message: string): Result.Result<never, CheckError> =>
  Result.fail(new CheckError({ reason, message }));
const scorecardInput = (
  selection: CheckSelection,
  required: readonly CheckId[],
): Scorecard.ScorecardInput => ({
  workload: "edit",
  requiredUnits: [...required],
  selectedUnits: [...selection.selectedUnits],
  cleanEquivalent: true,
  uniqueComputations: selection.selectedUnits.length,
  demandedOccurrences: required.length,
  reusedNodes: selection.omittedByEvidence.length,
  recomputedNodes: selection.selectedUnits.length,
  restoredOutputs: 0,
  omittedInvocations: selection.omittedByEvidence.length,
  coalescedWaits: 0,
  bytesRead: 0,
  bytesWritten: 0,
  bytesRetained: 0,
});
export const reconcileWithFullGate = (
  selection: CheckSelection,
  fullGateRequired: readonly CheckId[],
): Result.Result<Reconciliation, CheckError> =>
  Result.gen(function* () {
    const required = yield* Result.mapError(
      decodeRequired(fullGateRequired),
      (error) => new CheckError({ reason: "InvalidInput", message: error.message }),
    );
    const scorecard = yield* Result.mapError(
      Scorecard.computeScorecard(scorecardInput(selection, required)),
      (error) => new CheckError({ reason: "InvalidScorecard", message: error.message }),
    );
    if (scorecard.missedUnits > 0) {
      const missing = required.filter((id) => !selection.selectedUnits.includes(id));
      const message = `Selection missed ${scorecard.missedUnits} full-gate check(s): ${missing.join(", ")}`;
      return yield* gateError("MissedRequiredCheck", message);
    }
    if (scorecard.wrongSkip) {
      return yield* gateError("WrongSkip", "Selection would skip a required check");
    }
    return { scorecard, passed: true };
  });
