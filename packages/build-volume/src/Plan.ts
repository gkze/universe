/**
 * Pure reconciliation planner for `@universe/build-volume`.
 */
import type { PlanStep, VolumeSpec, VolumeState } from "#Schema";
import { Match } from "effect";

const configSteps = (
  spec: VolumeSpec,
  flags: {
    readonly ownedByUser: boolean;
    readonly spotlightDisabled: boolean;
    readonly metadataNeverIndexPresent: boolean;
    readonly fseventsNoLogPresent: boolean;
    readonly timeMachineExcluded: boolean;
    readonly hidden: boolean;
  },
): readonly PlanStep[] => {
  const checks: readonly (readonly [boolean, PlanStep])[] = [
    [!flags.ownedByUser, { _tag: "ChownVolume", mountPoint: spec.mountPoint, owner: spec.owner }],
    [!flags.spotlightDisabled, { _tag: "DisableSpotlight", mountPoint: spec.mountPoint }],
    [
      !flags.metadataNeverIndexPresent,
      { _tag: "WriteMetadataNeverIndex", mountPoint: spec.mountPoint },
    ],
    [
      spec.disableFseventsLog && !flags.fseventsNoLogPresent,
      { _tag: "DisableFseventsLog", mountPoint: spec.mountPoint },
    ],
    [!flags.timeMachineExcluded, { _tag: "ExcludeTimeMachine", mountPoint: spec.mountPoint }],
    [spec.hidden && !flags.hidden, { _tag: "HideVolume", mountPoint: spec.mountPoint }],
  ];
  return checks.filter(([needed]) => needed).map(([, step]) => step);
};

const freshVolumeFlags = {
  ownedByUser: false,
  spotlightDisabled: false,
  metadataNeverIndexPresent: false,
  fseventsNoLogPresent: false,
  timeMachineExcluded: false,
  hidden: false,
} as const;

/**
 * Compute the ordered, idempotent steps needed to converge `state` to `spec`.
 * For an unmounted volume, only `MountVolume` is planned so callers mount and
 * re-probe before running any elevated configuration steps.
 * @param spec - Desired volume configuration.
 * @param state - Observed live volume state.
 * @returns Ordered reconciliation steps (empty when already converged).
 */
export const plan = (spec: VolumeSpec, state: VolumeState): readonly PlanStep[] =>
  Match.valueTags(state, {
    Absent: ({ container }): readonly PlanStep[] => [
      {
        _tag: "CreateVolume",
        container,
        format: spec.caseSensitive ? "APFSX" : "APFS",
        name: spec.name,
      },
      ...configSteps(spec, freshVolumeFlags),
    ],
    Unmounted: ({ deviceIdentifier }): readonly PlanStep[] => [
      { _tag: "MountVolume", deviceIdentifier },
    ],
    Mounted: (mounted) => configSteps(spec, mounted),
  });

/**
 * Render a human-readable summary of a single reconciliation step.
 * @param step - Planned step.
 * @returns Concise description of the mutation.
 */
export const formatStep = (step: PlanStep): string =>
  Match.valueTags(step, {
    CreateVolume: ({ container, format, name }) =>
      `Create ${format} volume '${name}' in container ${container}`,
    MountVolume: ({ deviceIdentifier }) => `Mount APFS volume ${deviceIdentifier}`,
    ChownVolume: ({ mountPoint, owner }) => `Set owner of ${mountPoint} to ${owner}:staff`,
    DisableSpotlight: ({ mountPoint }) => `Disable and erase Spotlight index on ${mountPoint}`,
    WriteMetadataNeverIndex: ({ mountPoint }) => `Create ${mountPoint}/.metadata_never_index`,
    DisableFseventsLog: ({ mountPoint }) => `Create ${mountPoint}/.fseventsd/no_log`,
    ExcludeTimeMachine: ({ mountPoint }) => `Exclude ${mountPoint} from Time Machine`,
    HideVolume: ({ mountPoint }) => `Set UF_HIDDEN flag on ${mountPoint}`,
  });
