import { ApfsListJson, DiskInfoJson, VolumeName } from "#Schema";
import { Effect, Schema } from "effect";
import type { VolumeSpec, VolumeState } from "#Schema";
import { describe, expect, it } from "bun:test";
import { formatStep, plan } from "#Plan";

const baseSpec: VolumeSpec = {
  name: "Build",
  mountPoint: "/Volumes/Build",
  caseSensitive: true,
  disableFseventsLog: true,
  hidden: true,
  owner: "builder",
};

const convergedState: VolumeState = {
  _tag: "Mounted",
  container: "disk3",
  deviceIdentifier: "disk3s7",
  ownedByUser: true,
  spotlightDisabled: true,
  metadataNeverIndexPresent: true,
  fseventsNoLogPresent: true,
  timeMachineExcluded: true,
  hidden: true,
};

describe("build-volume schemas", () => {
  it("decodes DiskInfoJson ignoring extra diskutil keys", () => {
    const decoded = Effect.runSync(
      Schema.decodeUnknownEffect(DiskInfoJson)(
        JSON.stringify({
          APFSContainerReference: "disk3",
          FileVault: true,
          VolumeName: "Macintosh HD - Data",
        }),
      ),
    );
    expect(decoded.APFSContainerReference).toBe("disk3");
  });

  it("decodes ApfsListJson with optional Name and MountPoint", () => {
    const decoded = Effect.runSync(
      Schema.decodeUnknownEffect(ApfsListJson)(
        JSON.stringify({
          Containers: [
            {
              APFSContainerUUID: "uuid-1",
              Volumes: [
                {
                  DeviceIdentifier: "disk3s1",
                  Name: "Macintosh HD - Data",
                  MountPoint: "/System/Volumes/Data",
                },
                { DeviceIdentifier: "disk3s6" },
                { DeviceIdentifier: "disk3s7", Name: "Build", MountPoint: "/Volumes/Build" },
              ],
            },
          ],
        }),
      ),
    );
    expect(decoded.Containers[0]?.Volumes.map((vol) => vol.Name)).toEqual([
      "Macintosh HD - Data",
      undefined,
      "Build",
    ]);
  });
  it("rejects unsafe volume names containing path separators or traversal", () => {
    const decode = Schema.decodeUnknownOption(VolumeName);
    expect(decode("Build")._tag).toBe("Some");
    expect(decode("")._tag).toBe("None");
    expect(decode("..")._tag).toBe("None");
    expect(decode("../etc")._tag).toBe("None");
    expect(decode("foo/bar")._tag).toBe("None");
  });
});

describe("build-volume planner", () => {
  it("returns an empty plan when already converged", () => {
    expect(plan(baseSpec, convergedState)).toEqual([]);
  });

  it("plans full creation with APFSX when volume is absent", () => {
    const steps = plan(baseSpec, {
      _tag: "Absent",
      container: "disk3",
    });
    expect(steps.map((step) => step._tag)).toEqual([
      "CreateVolume",
      "ChownVolume",
      "DisableSpotlight",
      "WriteMetadataNeverIndex",
      "DisableFseventsLog",
      "ExcludeTimeMachine",
      "HideVolume",
    ]);
    const [first] = steps;
    expect(first).toBeDefined();
    if (first !== undefined) {
      expect(formatStep(first)).toContain("APFSX");
    }
  });

  it("plans only MountVolume when volume exists but is unmounted", () => {
    const steps = plan(baseSpec, {
      _tag: "Unmounted",
      container: "disk3",
      deviceIdentifier: "disk3s7",
    });
    expect(steps).toEqual([{ _tag: "MountVolume", deviceIdentifier: "disk3s7" }]);
  });

  it("omits optional fsevents and hidden steps when disabled in spec", () => {
    const steps = plan(
      { ...baseSpec, caseSensitive: false, disableFseventsLog: false, hidden: false },
      {
        ...convergedState,
        fseventsNoLogPresent: false,
        hidden: false,
      },
    );
    expect(steps).toEqual([]);
  });
});
