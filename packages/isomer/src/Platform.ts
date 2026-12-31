/**
 * Describe the supported Isomer host platforms and derive their artifact
 * names, reproducible linker arguments and advisory file-lock strategy.
 */
import { Data, Effect, Schema } from "effect";

type HostSpecShape = {
  readonly platform: string;
  readonly os: string;
  readonly arch: string;
  readonly rustTarget: string;
  readonly sharedLibraryExt: string;
  readonly sharedLibraryName: string;
  readonly staticLibraryName: string;
  readonly supportsFullFsync: boolean;
  readonly supportsSeatbelt: boolean;
  readonly supportsSwiftPM: boolean;
};

const specs = {
  MacOSARM64: {
    platform: "MacOSARM64",
    os: "darwin",
    arch: "arm64",
    rustTarget: "aarch64-apple-darwin",
    sharedLibraryExt: "dylib",
    sharedLibraryName: "isomer.dylib",
    staticLibraryName: "libisomer_turso.a",
    supportsFullFsync: true,
    supportsSeatbelt: true,
    supportsSwiftPM: true,
  },
  LinuxARM64: {
    platform: "LinuxARM64",
    os: "linux",
    arch: "arm64",
    rustTarget: "aarch64-unknown-linux-gnu",
    sharedLibraryExt: "so",
    sharedLibraryName: "isomer.so",
    staticLibraryName: "libisomer_turso.a",
    supportsFullFsync: false,
    supportsSeatbelt: false,
    supportsSwiftPM: false,
  },
  LinuxX86_64: {
    platform: "LinuxX86_64",
    os: "linux",
    arch: "x64",
    rustTarget: "x86_64-unknown-linux-gnu",
    sharedLibraryExt: "so",
    sharedLibraryName: "isomer.so",
    staticLibraryName: "libisomer_turso.a",
    supportsFullFsync: false,
    supportsSeatbelt: false,
    supportsSwiftPM: false,
  },
} as const satisfies Record<string, HostSpecShape>;

type HostSchema<Spec extends HostSpecShape> = Schema.Struct<{
  readonly [Field in keyof HostSpecShape]: Schema.Literal<Spec[Field]>;
}>;

const hostSchema = <const Spec extends HostSpecShape>(spec: Spec): HostSchema<Spec> =>
  Schema.Struct({
    platform: Schema.Literal<Spec["platform"]>(spec.platform),
    os: Schema.Literal<Spec["os"]>(spec.os),
    arch: Schema.Literal<Spec["arch"]>(spec.arch),
    rustTarget: Schema.Literal<Spec["rustTarget"]>(spec.rustTarget),
    sharedLibraryExt: Schema.Literal<Spec["sharedLibraryExt"]>(spec.sharedLibraryExt),
    sharedLibraryName: Schema.Literal<Spec["sharedLibraryName"]>(spec.sharedLibraryName),
    staticLibraryName: Schema.Literal<Spec["staticLibraryName"]>(spec.staticLibraryName),
    supportsFullFsync: Schema.Literal<Spec["supportsFullFsync"]>(spec.supportsFullFsync),
    supportsSeatbelt: Schema.Literal<Spec["supportsSeatbelt"]>(spec.supportsSeatbelt),
    supportsSwiftPM: Schema.Literal<Spec["supportsSwiftPM"]>(spec.supportsSwiftPM),
  });

export const HostPlatform = Schema.Union([
  hostSchema(specs.MacOSARM64),
  hostSchema(specs.LinuxARM64),
  hostSchema(specs.LinuxX86_64),
]);

export type HostPlatform = typeof HostPlatform.Type;
export type HostSpec = HostPlatform;
export type HostPlatformName = HostSpec["platform"];

const hosts: readonly HostSpec[] = Object.values(specs);

export class UnsupportedPlatform extends Data.TaggedError("UnsupportedPlatform")<{
  readonly os: string;
  readonly arch: string;
}> {
  public override get message(): string {
    return `Unsupported Isomer host platform: ${this.os}/${this.arch}`;
  }
}

export const detectPlatform = (
  os: string,
  arch: string,
): Effect.Effect<HostSpec, UnsupportedPlatform> => {
  const spec = hosts.find((candidate) => candidate.os === os && candidate.arch === arch);
  return spec === undefined
    ? Effect.fail(new UnsupportedPlatform({ os, arch }))
    : Effect.succeed(spec);
};

export const currentHostPlatform: Effect.Effect<HostSpec, UnsupportedPlatform> = Effect.gen(
  function* () {
    return yield* detectPlatform(process.platform, process.arch);
  },
);

export const sharedLibraryPath = (directory: string, spec: HostSpec): string =>
  `${directory}/${spec.sharedLibraryName}`;

const linkerArgs = {
  MacOSARM64: ["-Clink-arg=-Wl,-S"],
  LinuxARM64: ["-Clink-arg=-Wl,--strip-debug"],
  LinuxX86_64: ["-Clink-arg=-Wl,--strip-debug"],
} as const satisfies Record<HostPlatformName, readonly string[]>;

export const cargoLinkerArgs = (spec: HostSpec): readonly string[] => linkerArgs[spec.platform];

export type AdvisoryLockStrategy =
  | {
      readonly kind: "darwin-o-lock";
      readonly syscall: "open";
      readonly shared: "O_SHLOCK";
      readonly exclusive: "O_EXLOCK";
    }
  | {
      readonly kind: "linux-flock";
      readonly syscall: "flock";
      readonly shared: "LOCK_SH";
      readonly exclusive: "LOCK_EX";
    };

const lockStrategies = {
  darwin: {
    kind: "darwin-o-lock",
    syscall: "open",
    shared: "O_SHLOCK",
    exclusive: "O_EXLOCK",
  },
  linux: {
    kind: "linux-flock",
    syscall: "flock",
    shared: "LOCK_SH",
    exclusive: "LOCK_EX",
  },
} as const satisfies Record<HostSpec["os"], AdvisoryLockStrategy>;

export const advisoryLockStrategy = (spec: HostSpec): AdvisoryLockStrategy =>
  lockStrategies[spec.os];
