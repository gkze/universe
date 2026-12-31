/**
 * Typed, platform-neutral sandbox policy schemas, honest control derivation,
 * and fail-closed host probing. Control tables match `sandbox.blood` and
 * `sandbox.rs` 1-to-1; policy fingerprints use SHA-256 over the full
 * canonicalized policy (distinct from `sandbox.rs`'s 64-bit FNV-1a helper).
 */
import { Data, Effect, Schema } from "effect";
import { compareCodeUnits, sha256Hex } from "#Digest";

export const Control = Schema.Literals([
  "ImmutableInputs",
  "PrivateWrites",
  "CleanEnvironment",
  "ClosedDescriptors",
  "NoNetwork",
  "NoAmbientIPC",
  "ControlledClock",
  "ControlledEntropy",
  "Descendants",
  "DependencyTrace",
  "PathVirtualization",
  "MemoryLimit",
  "ProcessLimit",
]);
export type Control = typeof Control.Type;

export const ProfileKind = Schema.Literals([
  "wasm-pure",
  "macos-seatbelt",
  "macos-host",
  "linux-namespaces",
  "linux-landlock",
  "windows-staged",
  "windows-appcontainer",
]);
export type ProfileKind = typeof ProfileKind.Type;

export const NetworkPolicy = Schema.Literals([
  "deny",
  "isolated-loopback",
  "host-loopback",
  "allow",
]);
export type NetworkPolicy = typeof NetworkPolicy.Type;

export const IPCPolicy = Schema.Union([
  Schema.Struct({ mode: Schema.Literal("deny") }),
  Schema.Struct({ mode: Schema.Literal("os-minimum") }),
  Schema.Struct({ mode: Schema.Literal("allow-named"), names: Schema.Array(Schema.String) }),
]);
export type IPCPolicy = typeof IPCPolicy.Type;

export const EnvVar = Schema.Struct({ key: Schema.String, value: Schema.String });
export type EnvVar = typeof EnvVar.Type;

export const FilesystemPolicy = Schema.Struct({
  readOnly: Schema.Array(Schema.String),
  executable: Schema.Array(Schema.String),
  readWrite: Schema.Array(Schema.String),
  virtualWorkRoot: Schema.optional(Schema.String),
});
export type FilesystemPolicy = typeof FilesystemPolicy.Type;

export const EnvironmentPolicy = Schema.Struct({
  clear: Schema.Boolean,
  vars: Schema.Array(EnvVar),
  closeExtraFDs: Schema.Boolean,
});
export type EnvironmentPolicy = typeof EnvironmentPolicy.Type;

export const ResourceLimits = Schema.Struct({
  timeoutMs: Schema.Number,
  memoryBytes: Schema.optional(Schema.Number),
  maxProcs: Schema.optional(Schema.Number),
});
export type ResourceLimits = typeof ResourceLimits.Type;

export const SandboxPolicy = Schema.Struct({
  filesystem: FilesystemPolicy,
  environment: EnvironmentPolicy,
  network: NetworkPolicy,
  ipc: IPCPolicy,
  limits: ResourceLimits,
  requiredControls: Schema.Array(Control),
});
export type SandboxPolicy = typeof SandboxPolicy.Type;

export const HostOS = Schema.Literals(["darwin", "linux", "win32"]);
export type HostOS = typeof HostOS.Type;

export class SandboxError extends Data.TaggedError("SandboxError")<{
  readonly reason: "UnsupportedPlatform" | "MissingControl" | "InvalidPolicy";
  readonly message: string;
  readonly control?: Control;
}> {}

export type SandboxOffer = {
  readonly profile: ProfileKind;
  readonly fingerprint: string;
  readonly offered: readonly Control[];
  readonly required: readonly Control[];
};

const unixBase: readonly Control[] = [
  "ImmutableInputs",
  "PrivateWrites",
  "CleanEnvironment",
  "ClosedDescriptors",
  "NoNetwork",
  "Descendants",
];

const offeredByProfile: Record<ProfileKind, readonly Control[]> = {
  "wasm-pure": [
    ...unixBase,
    "NoAmbientIPC",
    "ControlledClock",
    "ControlledEntropy",
    "DependencyTrace",
  ],
  "macos-seatbelt": unixBase,
  "macos-host": ["CleanEnvironment", "Descendants"],
  "linux-namespaces": ["CleanEnvironment", "NoNetwork"],
  "linux-landlock": [],
  "windows-staged": [],
  "windows-appcontainer": [],
};

const profileHostOS: Record<ProfileKind, readonly HostOS[]> = {
  "wasm-pure": ["darwin", "linux", "win32"],
  "macos-seatbelt": ["darwin"],
  "macos-host": ["darwin"],
  "linux-namespaces": ["linux"],
  "linux-landlock": [],
  "windows-staged": [],
  "windows-appcontainer": [],
};

const derivedRules: readonly {
  readonly applies: (policy: SandboxPolicy) => boolean;
  readonly controls: readonly Control[];
}[] = [
  {
    applies: (policy) =>
      policy.filesystem.readOnly.length > 0 || policy.filesystem.executable.length > 0,
    controls: ["ImmutableInputs"],
  },
  { applies: (policy) => policy.filesystem.readWrite.length > 0, controls: ["PrivateWrites"] },
  {
    applies: (policy) => policy.filesystem.virtualWorkRoot !== undefined,
    controls: ["PathVirtualization"],
  },
  { applies: (policy) => policy.environment.clear, controls: ["CleanEnvironment"] },
  { applies: (policy) => policy.environment.closeExtraFDs, controls: ["ClosedDescriptors"] },
  { applies: (policy) => policy.network === "deny", controls: ["NoNetwork"] },
  {
    applies: (policy) => policy.network === "isolated-loopback",
    controls: ["NoNetwork", "NoAmbientIPC"],
  },
  { applies: (policy) => policy.ipc.mode === "deny", controls: ["NoAmbientIPC"] },
  { applies: (policy) => policy.limits.memoryBytes !== undefined, controls: ["MemoryLimit"] },
  { applies: (policy) => policy.limits.maxProcs !== undefined, controls: ["ProcessLimit"] },
];

export const offeredControls = (profile: ProfileKind): readonly Control[] =>
  offeredByProfile[profile];

export const requiredControls = (policy: SandboxPolicy): readonly Control[] => {
  const implied = derivedRules.flatMap((rule) => (rule.applies(policy) ? rule.controls : []));
  return [...new Set<Control>([...policy.requiredControls, ...implied, "Descendants"])].toSorted(
    compareCodeUnits,
  );
};

const canonicalEnv = (vars: readonly EnvVar[]): readonly EnvVar[] => {
  const byKey = new Map<string, string>();
  for (const entry of vars) {
    byKey.set(entry.key, entry.value);
  }
  return [...byKey.entries()]
    .toSorted(([left], [right]) => compareCodeUnits(left, right))
    .map(([key, value]) => ({ key, value }));
};

const optionalField = <Value>(value: Value | undefined) =>
  value === undefined ? { present: false } : { present: true, value };

export const policyFingerprint = (profile: ProfileKind, policy: SandboxPolicy): string => {
  const canonical = JSON.stringify({
    profile,
    filesystem: {
      readOnly: [...new Set(policy.filesystem.readOnly)].toSorted(compareCodeUnits),
      executable: [...new Set(policy.filesystem.executable)].toSorted(compareCodeUnits),
      readWrite: [...new Set(policy.filesystem.readWrite)].toSorted(compareCodeUnits),
      virtualWorkRoot: optionalField(policy.filesystem.virtualWorkRoot),
    },
    environment: {
      clear: policy.environment.clear,
      closeExtraFDs: policy.environment.closeExtraFDs,
      vars: canonicalEnv(policy.environment.vars),
    },
    network: policy.network,
    ipc:
      policy.ipc.mode === "allow-named"
        ? { mode: "allow-named", names: [...new Set(policy.ipc.names)].toSorted(compareCodeUnits) }
        : policy.ipc,
    limits: {
      timeoutMs: policy.limits.timeoutMs,
      memoryBytes: optionalField(policy.limits.memoryBytes),
      maxProcs: optionalField(policy.limits.maxProcs),
    },
    requiredControls: requiredControls(policy),
  });
  return `${profile}/v1:${sha256Hex(canonical)}`;
};

const currentHostOS = (): Effect.Effect<HostOS, SandboxError> => {
  const { platform } = process;
  if (platform === "darwin" || platform === "linux" || platform === "win32") {
    return Effect.succeed(platform);
  }
  return Effect.fail(
    new SandboxError({
      reason: "UnsupportedPlatform",
      message: `Unsupported host operating system: ${platform}`,
    }),
  );
};

const checkControls = (
  profile: ProfileKind,
  policy: SandboxPolicy,
): Effect.Effect<SandboxOffer, SandboxError> => {
  const offered = offeredControls(profile);
  const required = requiredControls(policy);
  const missing = required.find((control) => !offered.includes(control));
  if (missing !== undefined) {
    return Effect.fail(
      new SandboxError({
        reason: "MissingControl",
        control: missing,
        message: `Sandbox profile ${profile} does not enforce required control ${missing}`,
      }),
    );
  }
  return Effect.succeed({
    profile,
    fingerprint: policyFingerprint(profile, policy),
    offered,
    required,
  });
};

export const probePolicy = (
  profile: ProfileKind,
  policy: SandboxPolicy,
  hostOS?: HostOS,
): Effect.Effect<SandboxOffer, SandboxError> =>
  Effect.gen(function* () {
    const resolvedOS = hostOS ?? (yield* currentHostOS());
    if (!profileHostOS[profile].includes(resolvedOS)) {
      return yield* new SandboxError({
        reason: "UnsupportedPlatform",
        message: `Sandbox profile ${profile} is not supported on ${resolvedOS}`,
      });
    }
    if (!Number.isFinite(policy.limits.timeoutMs) || policy.limits.timeoutMs <= 0) {
      return yield* new SandboxError({
        reason: "InvalidPolicy",
        message: "Sandbox timeoutMs must be a positive finite number",
      });
    }
    return yield* checkControls(profile, policy);
  });

export const defaultNativePolicy = (workRoot: string): SandboxPolicy => ({
  filesystem: {
    readOnly: ["/System", "/usr/lib"],
    executable: ["/usr/bin"],
    readWrite: [workRoot],
  },
  environment: {
    clear: true,
    vars: [{ key: "SOURCE_DATE_EPOCH", value: "0" }],
    closeExtraFDs: true,
  },
  network: "deny",
  ipc: { mode: "os-minimum" },
  limits: { timeoutMs: 60_000 },
  requiredControls: [],
});
