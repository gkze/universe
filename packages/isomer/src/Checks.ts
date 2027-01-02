/**
 * Model Universe's repository gates as a declarative Schema catalog. Map
 * changed files to required checks, omit a check only with complete verified
 * evidence, and reconcile the selection with an independent full gate.
 */
// oxlint-disable eslint/max-lines -- Catalog definitions and selection/reconciliation stay together.
import * as Scorecard from "#Scorecard";
import { Data, Option, Result, Schema } from "effect";
import { Digest, compareCodeUnits, sha256Hex } from "#Digest";

type CatalogRow = readonly [string, readonly string[]];
const globs = (text: string): readonly string[] => text.split(" ");
const rust = ["**/*.rs", "**/Cargo.toml", "Cargo.lock"];
const ts = ["**/*.ts", "**/*.tsx"];
const script = [...ts, "**/*.js", "**/*.mjs", "**/*.cjs"];
const blood = ["**/*.blood"];
const swift = ["**/*.swift"];
const knipPatterns = ["**/*.ts", "**/*.tsx", "**/*.js", "**/package.json", ".config/knip.json"];
const isomerIntegrationGlobs =
  "packages/{blood-effect,isomer,oxlint-effect}/** packages/meerkat/{Isomer.ts,LICENSE,Package.swift,package.json,tsconfig.json} packages/meerkat/src/{Isomer.integration,SwiftExecutables}.ts packages/*/Isomer.ts packages/*/mise.toml apps/cli-universe/src/IsomerComposition.integration.ts apps/device-*/** apps/user-*/** .oxlintrc.json package.lock Cargo.toml Cargo.lock mise.toml tsconfig.json bun.lock workspace.blood mise.lock";
const harperGlobs = globs("**/*.ts **/*.tsx **/*.js **/*.rs **/*.swift **/*.lua **/*.toml **/*.sh");
const bloodTestGlobs = globs(
  "**/*.blood package.lock mise.toml packages/antfly/mise.toml packages/autobrain/mise.toml",
);
const swiftTestGlobs = globs(
  "packages/macos-tcc/**/*.swift packages/sequoia-secure-enclave/**/*.swift",
);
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
  "isomer-integration": ["mise", globs(isomerIntegrationGlobs)],
  knip: ["knip", knipPatterns],
  "knip-production": ["knip", knipPatterns],
  "affected-bun": ["bun", ["packages/*/src/**/*.ts", "apps/*/src/**/*.ts"]],
  v8r: ["v8r", ["**/*.json", "**/*.jsonc", "**/*.json5", "**/*.yml", "**/*.yaml"]],
  agnix: ["agnix", ["**/SKILL.md", "packages/skills/files/skills/**/*.md"]],
  harper: ["harper-cli", harperGlobs],
  typos: ["typos", ["**/*"]],
  gitleaks: ["gitleaks", ["**/*"]],
  stylua: ["stylua", ["**/*.lua"]],
  selene: ["selene", ["**/*.lua"]],
  bloodfmt: ["bloodfmt", blood],
  "blood-check": ["blood", [...blood, "package.lock"]],
  "blood-lint": ["blood", ["packages/*/src/**/*.blood"]],
  "blood-test": ["blood", bloodTestGlobs],
  "quint-typecheck": ["quint", ["**/*.qnt"]],
  "quint-test": ["quint", ["**/*.qnt"]],
  "quint-evaluation": ["quint", ["packages/isomer/**", "mise.lock"]],
  "quint-computation": ["quint", ["packages/isomer/**", "mise.lock"]],
  "quint-intent": ["quint", ["packages/isomer/**", "mise.lock"]],
  lean: ["lean", ["**/*.lean"]],
  rumdl: ["rumdl", ["**/*.md"]],
  "lychee-local": ["lychee", ["**/*"]],
  lychee: ["lychee", ["**/*.md"]],
  "repository-policy": ["universe", ["**/*"]],
  "swift-format": ["swift-format", swift],
  swiftlint: ["swiftlint", swift],
  "swift-test": ["swift", swiftTestGlobs],
  "schema-codegen-check": [
    "bun",
    [
      "mise.toml",
      "mise.lock",
      "packages/schema-codegen/src/**",
      "packages/appearance/src/CodexConfigSchema.ts",
      "packages/starship/src/StarshipConfigSchema.ts",
    ],
  ],
  "codegen-integration": [
    "bun",
    [
      "packages/{hyperjump-effect,oxlint-effect,schema-codegen,tsrs-effect}/**",
      "mise.toml",
      "mise.lock",
      "bun.lock",
      "tsconfig.json",
    ],
  ],
  "meerkat-effect": [
    "universe",
    [
      "bun.lock",
      "packages/meerkat/package.json",
      "packages/meerkat/src/EffectBundle.ts",
      "packages/meerkat/src/Cli.ts",
    ],
  ],
  "clippy-meerkat": ["cargo-clippy", ["packages/meerkat/**"]],
  "cargo-test-meerkat": ["cargo", ["packages/meerkat/**"]],
  "swift-test-meerkat": ["universe", ["packages/meerkat/**"]],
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
const globalConfigNames = new Set(
  globs(
    "AGENTS.md Cargo.lock Cargo.toml bun.lock mise.lock mise.toml package.json package.lock tsconfig.json workspace.blood .oxlintrc.json",
  ),
);
const isGlobalConfig = (path: string): boolean =>
  path.startsWith(".config/") || globalConfigNames.has(path.slice(path.lastIndexOf("/") + 1));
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
  const pairs = uniqueSorted(files).map((file) => [file, fileDigests.get(file)] as const);
  if (pairs.some(([, digest]) => digest === undefined)) return Option.none();

  const entries = pairs.map(([file, digest]) => `${file}:${digest}`);
  return Option.some(sha256Hex(JSON.stringify(entries)));
};
const checkInputDigest = (
  definition: CheckDefinition,
  files: readonly string[],
  fileDigests: ReadonlyMap<string, Digest>,
): Option.Option<Digest> =>
  contentInputDigest(matchedFiles(definition, [...files, ...fileDigests.keys()]), fileDigests);
const policyDigestFor = (definition: CheckDefinition, configDigest: Digest): Digest =>
  sha256Hex(JSON.stringify({ definition, configDigest }));
export type EvidenceRequest = {
  readonly check: CheckId;
  readonly changedFiles?: readonly string[];
  readonly fileDigests: ReadonlyMap<string, Digest>;
  readonly toolDigests: ReadonlyMap<CheckId, Digest>;
  readonly configDigest: Digest;
  readonly passed?: boolean;
};
export const evidenceFor = (request: EvidenceRequest): Option.Option<CheckEvidence> => {
  const definition = definitionFor(request.check);
  const input = checkInputDigest(definition, request.changedFiles ?? [], request.fileDigests);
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
export type CheckSelectionOptions = {
  readonly fileDigests?: ReadonlyMap<string, Digest>;
  readonly toolDigests?: ReadonlyMap<CheckId, Digest>;
  readonly configDigest?: Digest;
  readonly evidence?: ReadonlyMap<CheckId, CheckEvidence>;
  readonly inventoryComplete?: boolean;
};
const completeInventory = (options: CheckSelectionOptions): boolean =>
  options.inventoryComplete === true;
const decodeEvidence = Schema.decodeUnknownResult(CheckEvidence);
const verifiedEvidence = (
  id: CheckId,
  files: readonly string[],
  options: CheckSelectionOptions,
): boolean => {
  const definition = definitionFor(id);
  const input = checkInputDigest(definition, files, options.fileDigests ?? new Map());
  const tool = options.toolDigests?.get(id);
  const candidate = options.evidence?.get(id);
  const decoded = candidate === undefined ? undefined : decodeEvidence(candidate);
  return (
    Option.isSome(input) &&
    tool !== undefined &&
    options.configDigest !== undefined &&
    decoded !== undefined &&
    Result.isSuccess(decoded) &&
    decoded.success.passed &&
    decoded.success.check === id &&
    decoded.success.inputDigest === input.value &&
    decoded.success.toolDigest === tool &&
    decoded.success.policyDigest === policyDigestFor(definition, options.configDigest)
  );
};
const wideningReasons = (files: readonly string[]): readonly string[] =>
  files.flatMap((file) => {
    if (isGlobalConfig(file)) return [`Global configuration changed: ${file}`];

    return isRecognizedFile(file) ? [] : [`Unknown file inputs widened selection: ${file}`];
  });
const requiredChecks = (files: readonly string[]): readonly CheckId[] =>
  checkIds.filter((id) => files.some((file) => matchesCheck(definitionFor(id), file)));
const classifyChecks = (
  required: readonly CheckId[],
  files: readonly string[],
  options: CheckSelectionOptions,
): Pick<CheckSelection, "selectedUnits" | "omittedByEvidence"> => {
  const omittedByEvidence = completeInventory(options)
    ? required.filter((id) => verifiedEvidence(id, files, options))
    : [];
  const omittedSet = new Set(omittedByEvidence);
  return { selectedUnits: required.filter((id) => !omittedSet.has(id)), omittedByEvidence };
};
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
  const classified = classifyChecks(requiredUnits, files, options);
  return { changedFiles: files, requiredUnits, ...classified, widened: false, reasons: [] };
};
const gateError = (reason: CheckErrorReason, message: string): Result.Result<never, CheckError> =>
  Result.fail(new CheckError({ reason, message }));
const decodeIds = (ids: readonly CheckId[]): Result.Result<readonly CheckId[], CheckError> =>
  Result.mapError(
    Schema.decodeUnknownResult(Schema.Array(CheckId))(ids),
    (error) => new CheckError({ reason: "InvalidInput", message: error.message }),
  );
const verifiedOmissionsFor = (
  selection: CheckSelection,
  required: readonly CheckId[],
  options: CheckSelectionOptions,
): readonly CheckId[] => {
  if (
    selection.widened ||
    wideningReasons(selection.changedFiles).length > 0 ||
    !completeInventory(options)
  )
    return [];

  const req = new Set(required);
  const sel = new Set(selection.selectedUnits);
  return [...new Set(selection.omittedByEvidence)].filter(
    (id) => req.has(id) && !sel.has(id) && verifiedEvidence(id, selection.changedFiles, options),
  );
};
const scorecardInput = (
  selection: CheckSelection,
  required: readonly CheckId[],
  verifiedOmissions: readonly CheckId[],
): Scorecard.ScorecardInput => ({
  workload: "edit",
  requiredUnits: [...required],
  selectedUnits: [...selection.selectedUnits, ...verifiedOmissions],
  cleanEquivalent: true,
  uniqueComputations: selection.selectedUnits.length,
  demandedOccurrences: required.length,
  reusedNodes: verifiedOmissions.length,
  recomputedNodes: selection.selectedUnits.length,
  restoredOutputs: 0,
  omittedInvocations: verifiedOmissions.length,
  coalescedWaits: 0,
  bytesRead: 0,
  bytesWritten: 0,
  bytesRetained: 0,
});
const checkCoverage = (
  scorecard: Scorecard.ReuseScorecard,
  covered: ReadonlySet<string>,
): Result.Result<Reconciliation, CheckError> => {
  if (scorecard.missedUnits > 0) {
    const missing = scorecard.requiredUnits.filter((id) => !covered.has(id)).join(", ");
    const msg = `Selection missed ${scorecard.missedUnits} full-gate check(s): ${missing}`;
    return gateError("MissedRequiredCheck", msg);
  }
  return scorecard.wrongSkip
    ? gateError("WrongSkip", "Selection would skip a required check")
    : Result.succeed({ scorecard, passed: true });
};
export const reconcileWithFullGate = (
  selection: CheckSelection,
  fullGateRequired: readonly CheckId[],
  options: CheckSelectionOptions = {},
): Result.Result<Reconciliation, CheckError> =>
  Result.gen(function* () {
    const required = yield* decodeIds(fullGateRequired);
    yield* decodeIds(selection.omittedByEvidence);
    const omitted = verifiedOmissionsFor(selection, required, options);
    const scorecard = yield* Result.mapError(
      Scorecard.computeScorecard(scorecardInput(selection, required, omitted)),
      (error) => new CheckError({ reason: "InvalidScorecard", message: error.message }),
    );
    return yield* checkCoverage(scorecard, new Set([...selection.selectedUnits, ...omitted]));
  });
