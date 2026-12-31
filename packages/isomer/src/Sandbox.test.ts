/**
 * Verify honest control derivation, fail-closed host probing and deterministic
 * fingerprinting across all platform sandbox profiles.
 */
import { defaultNativePolicy, policyFingerprint, probePolicy, requiredControls } from "#Sandbox";
import { describe, expect, it } from "bun:test";
import { Effect } from "effect";
import type { SandboxPolicy } from "#Sandbox";

describe("Sandbox policy contract", () => {
  it("accepts honest native policies on macOS Seatbelt and rejects unimplemented profiles", () => {
    const policy = defaultNativePolicy("/tmp/isomer-work");
    const macOffer = Effect.runSync(probePolicy("macos-seatbelt", policy, "darwin"));
    expect(macOffer.profile).toBe("macos-seatbelt");

    // Unimplemented profiles return failure on their respective OSes.
    const winErr = Effect.runSync(Effect.flip(probePolicy("windows-staged", policy, "win32")));
    expect(winErr.reason).toBe("UnsupportedPlatform");
    const landlockErr = Effect.runSync(Effect.flip(probePolicy("linux-landlock", policy, "linux")));
    expect(landlockErr.reason).toBe("UnsupportedPlatform");
    // LinuxNamespaces is qualified on Linux 7.2.12 aarch64 (pivot_root + CLONE_NEWPID/NET/IPC).
    const linuxOffer = Effect.runSync(probePolicy("linux-namespaces", policy, "linux"));
    expect(linuxOffer.profile).toBe("linux-namespaces");
    expect(linuxOffer.offered).toContain("NoAmbientIPC");
  });

  it("fails closed when a policy requires controls the backend cannot enforce", () => {
    const base = defaultNativePolicy("/tmp/isomer-work");

    const withVirtualRoot: SandboxPolicy = {
      ...base,
      filesystem: { ...base.filesystem, virtualWorkRoot: "/work" },
    };
    expect(requiredControls(withVirtualRoot)).toContain("PathVirtualization");
    const macVRoot = Effect.runSync(
      Effect.flip(probePolicy("macos-seatbelt", withVirtualRoot, "darwin")),
    );
    expect([macVRoot.reason, macVRoot.control]).toEqual(["MissingControl", "PathVirtualization"]);

    const withIsolatedLoopback: SandboxPolicy = { ...base, network: "isolated-loopback" };
    const macIso = Effect.runSync(
      Effect.flip(probePolicy("macos-seatbelt", withIsolatedLoopback, "darwin")),
    );
    expect([macIso.reason, macIso.control]).toEqual(["MissingControl", "NoAmbientIPC"]);

    const withStrictIPC: SandboxPolicy = { ...base, ipc: { mode: "deny" } };
    const macIPC = Effect.runSync(
      Effect.flip(probePolicy("macos-seatbelt", withStrictIPC, "darwin")),
    );
    expect([macIPC.reason, macIPC.control]).toEqual(["MissingControl", "NoAmbientIPC"]);

    const withMemCap: SandboxPolicy = {
      ...base,
      limits: { ...base.limits, memoryBytes: 256 * 1024 * 1024 },
    };
    const macMem = Effect.runSync(Effect.flip(probePolicy("macos-seatbelt", withMemCap, "darwin")));
    expect([macMem.reason, macMem.control]).toEqual(["MissingControl", "MemoryLimit"]);

    const withProcCap: SandboxPolicy = { ...base, limits: { ...base.limits, maxProcs: 16 } };
    const macProcs = Effect.runSync(
      Effect.flip(probePolicy("macos-seatbelt", withProcCap, "darwin")),
    );
    expect([macProcs.reason, macProcs.control]).toEqual(["MissingControl", "ProcessLimit"]);
  });

  it("refuses cross-OS profile selection and distinguishes profile fingerprints", () => {
    const policy = defaultNativePolicy("/tmp/isomer-work");
    const wrongOS = Effect.runSync(Effect.flip(probePolicy("linux-namespaces", policy, "darwin")));
    expect(wrongOS.reason).toBe("UnsupportedPlatform");

    const hostLoopback: SandboxPolicy = { ...policy, network: "host-loopback" };
    expect(policyFingerprint("macos-seatbelt", policy)).not.toBe(
      policyFingerprint("macos-seatbelt", hostLoopback),
    );
    expect(policyFingerprint("macos-seatbelt", policy)).not.toBe(
      policyFingerprint("macos-host", policy),
    );
    // Optional field presence is distinguished from empty string / zero.
    const emptyVRoot: SandboxPolicy = {
      ...policy,
      filesystem: { ...policy.filesystem, virtualWorkRoot: "" },
    };
    expect(policyFingerprint("macos-seatbelt", policy)).not.toBe(
      policyFingerprint("macos-seatbelt", emptyVRoot),
    );
  });
});
