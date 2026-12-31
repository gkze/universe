/**
 * Verify supported host descriptors, artifact names, linker flags and
 * advisory lock strategies for the Isomer cross-platform build.
 */
import * as Testing from "effected/bun/testing";
import { Effect, Schema } from "effect";
import {
  HostPlatform,
  advisoryLockStrategy,
  cargoLinkerArgs,
  currentHostPlatform,
  detectPlatform,
  sharedLibraryPath,
} from "#Platform";
import { describe, expect, test } from "bun:test";

const macos = {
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
} as const;

const linuxArm64 = {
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
} as const;

const linuxX86 = {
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
} as const;

const supported = [macos, linuxArm64, linuxX86] as const;

describe("detectPlatform", () => {
  Testing.effect("maps every supported operating system and architecture to its descriptor", () =>
    Effect.gen(function* () {
      for (const spec of supported) {
        expect(yield* detectPlatform(spec.os, spec.arch)).toEqual(spec);
      }
    }),
  );

  Testing.effect("rejects unsupported operating systems and architectures without fallback", () =>
    Effect.gen(function* () {
      const rejected = [
        ["win32", "x64"],
        ["win32", "arm64"],
        ["darwin", "x64"],
        ["linux", "ia32"],
        ["linux", "riscv64"],
        ["freebsd", "arm64"],
      ] as const;
      for (const [os, arch] of rejected) {
        const failure = yield* Effect.flip(detectPlatform(os, arch));
        expect(failure).toMatchObject({ _tag: "UnsupportedPlatform", os, arch });
        expect(failure.message).toContain(os);
        expect(failure.message).toContain(arch);
      }
    }),
  );

  Testing.effect("currentHostPlatform agrees with detectPlatform for the running process", () =>
    Effect.gen(function* () {
      const expected = yield* Effect.match(detectPlatform(process.platform, process.arch), {
        onSuccess: (spec) => ({ supported: true, spec }),
        onFailure: (error) => ({ supported: false, os: error.os, arch: error.arch }),
      });
      const actual = yield* Effect.match(currentHostPlatform, {
        onSuccess: (spec) => ({ supported: true, spec }),
        onFailure: (error) => ({ supported: false, os: error.os, arch: error.arch }),
      });
      expect(actual).toEqual(expected);
    }),
  );
});

describe("artifact names and targets", () => {
  test("selects the Rust target triple and shared library names for each platform", () => {
    expect(macos.rustTarget).toBe("aarch64-apple-darwin");
    expect(linuxArm64.rustTarget).toBe("aarch64-unknown-linux-gnu");
    expect(linuxX86.rustTarget).toBe("x86_64-unknown-linux-gnu");
    expect(macos.sharedLibraryExt).toBe("dylib");
    expect(macos.sharedLibraryName).toBe("isomer.dylib");
    expect(linuxArm64.sharedLibraryExt).toBe("so");
    expect(linuxArm64.sharedLibraryName).toBe("isomer.so");
    expect(linuxX86.sharedLibraryExt).toBe("so");
    expect(linuxX86.sharedLibraryName).toBe("isomer.so");
    for (const spec of supported) {
      expect(spec.staticLibraryName).toBe("libisomer_turso.a");
    }
  });

  test("joins the shared library name to the build directory", () => {
    expect(sharedLibraryPath("/build/current", macos)).toBe("/build/current/isomer.dylib");
    expect(sharedLibraryPath("/build/current", linuxArm64)).toBe("/build/current/isomer.so");
    expect(sharedLibraryPath("/build/current", linuxX86)).toBe("/build/current/isomer.so");
  });

  test("keeps Darwin-only capabilities on macOS", () => {
    expect(macos).toMatchObject({
      supportsFullFsync: true,
      supportsSeatbelt: true,
      supportsSwiftPM: true,
    });
    for (const spec of [linuxArm64, linuxX86]) {
      expect(spec).toMatchObject({
        supportsFullFsync: false,
        supportsSeatbelt: false,
        supportsSwiftPM: false,
      });
    }
  });
});

describe("cargoLinkerArgs", () => {
  test("uses Darwin linker flags on macOS and strip-debug on Linux", () => {
    expect(cargoLinkerArgs(macos)).toEqual(["-Clink-arg=-Wl,-S"]);
    expect(cargoLinkerArgs(linuxArm64)).toEqual(["-Clink-arg=-Wl,--strip-debug"]);
    expect(cargoLinkerArgs(linuxX86)).toEqual(["-Clink-arg=-Wl,--strip-debug"]);
  });
});

describe("advisoryLockStrategy", () => {
  test("uses O_SHLOCK and O_EXLOCK on Darwin", () => {
    expect(advisoryLockStrategy(macos)).toEqual({
      kind: "darwin-o-lock",
      syscall: "open",
      shared: "O_SHLOCK",
      exclusive: "O_EXLOCK",
    });
  });

  test("uses flock on an open descriptor on Linux", () => {
    for (const spec of [linuxArm64, linuxX86]) {
      expect(advisoryLockStrategy(spec)).toEqual({
        kind: "linux-flock",
        syscall: "flock",
        shared: "LOCK_SH",
        exclusive: "LOCK_EX",
      });
    }
  });
});

describe("HostPlatform schema", () => {
  Testing.effect("accepts complete descriptors and rejects mismatched platform fields", () =>
    Effect.gen(function* () {
      const decode = Schema.decodeUnknownEffect(HostPlatform, { onExcessProperty: "error" });
      for (const spec of supported) {
        expect(yield* decode(spec)).toEqual(spec);
      }
      for (const invalid of [
        { ...macos, arch: "x64" },
        { ...linuxArm64, os: "darwin" },
        { ...linuxX86, sharedLibraryName: "isomer.dylib" },
        { ...macos, unexpected: true },
      ]) {
        const failure = yield* Effect.flip(decode(invalid));
        expect(failure._tag).toBe("SchemaError");
      }
    }),
  );
});
