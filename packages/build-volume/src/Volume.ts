/**
 * Reconcile one APFS volume, retaining its UUID across every transition.
 */
import { Console, Effect, Match } from "effect";
import { DriftError, ProbeError } from "#Schema";
import type { PlanStep, VolumeIdentity, VolumeSpec, VolumeState } from "#Schema";
import { changed, select } from "#Identity";
import { checkRecord, create } from "#Creation";
import { formatStep, plan } from "#Plan";
import { Run } from "effected/commands/Run";
import { invoke } from "#MarkerCommand";
import { probeMounted } from "#Mounted";

const inspect = Effect.fn("BuildVolume.inspect")(function* (
  spec: VolumeSpec,
  allowInspection: boolean,
  expected?: VolumeIdentity,
) {
  const selected = yield* select(spec, expected);
  yield* checkRecord(spec, selected);
  return selected._tag === "Mounted"
    ? yield* probeMounted(spec, selected, allowInspection)
    : selected;
});

/** Inspect the live volume without requesting elevation. */
export const probe = Effect.fn("BuildVolume.probe")(function* (spec: VolumeSpec) {
  return yield* inspect(spec, false).pipe(Effect.scoped);
});

type Mounted = Extract<VolumeState, { _tag: "Mounted" }>;
type Configuration = {
  readonly spec: VolumeSpec;
  readonly mounted: Mounted;
};

const reject = () => Effect.fail(changed());

/** Apply a configuration step only in the context of a verified mounted volume. */
const configureStep = Effect.fn("BuildVolume.configureStep")(function* (
  step: PlanStep,
  context: Configuration,
) {
  const { spec, mounted } = context;
  const service = (operation: "disable" | "erase" | "exclude") =>
    invoke(spec, mounted, { operation, argument: "" });
  yield* Match.valueTags(step, {
    CreateVolume: reject,
    MountVolume: reject,
    ChownVolume: () => invoke(spec, mounted, { operation: "owner", argument: spec.owner }),
    DisableSpotlight: () => service("disable").pipe(Effect.andThen(service("erase"))),
    WriteMetadataNeverIndex: () => invoke(spec, mounted, { operation: "metadata", argument: "" }),
    DisableFseventsLog: () =>
      invoke(spec, mounted, { operation: "events", argument: mounted.eventsDirectory }),
    ExcludeTimeMachine: () => service("exclude"),
    HideVolume: () => invoke(spec, mounted, { operation: "hide", argument: "" }),
  });
});

const mount = Effect.fn("BuildVolume.mount")(function* (
  spec: VolumeSpec,
  identity: VolumeIdentity,
) {
  const selected = yield* select(spec, identity);
  if (selected._tag !== "Unmounted") {
    yield* Effect.fail(changed());
  }
  yield* Run.terminal(["/usr/sbin/diskutil", "mount", identity.deviceIdentifier]);
});

/** Apply a step from plan after confirming its original target and current drift. */
export const applyStep = Effect.fn("BuildVolume.applyStep")(function* (step: PlanStep) {
  if (step.basis === undefined) {
    yield* Effect.fail(
      new ProbeError({ message: "Use a step returned by plan to retain the target identity" }),
    );
    return;
  }
  const { spec, state } = step.basis;
  const current = yield* inspect(spec, true, state._tag === "Absent" ? undefined : state);
  const next = plan(spec, current).find((item) => item._tag === step._tag);
  if (
    current._tag !== state._tag ||
    state.container !== current.container ||
    next === undefined ||
    formatStep(next) !== formatStep(step) ||
    (current._tag === "Mounted" &&
      state._tag === "Mounted" &&
      current.eventsDirectory !== state.eventsDirectory)
  ) {
    yield* Effect.fail(changed());
    return;
  }
  yield* Match.valueTags(current, {
    Absent: ({ container }) => create(spec, container).pipe(Effect.asVoid),
    Unmounted: (identity) => mount(spec, identity),
    Mounted: (mounted) => configureStep(next, { spec, mounted }),
  });
});

const verify = Effect.fn("BuildVolume.verify")(function* (spec: VolumeSpec, state: VolumeState) {
  const remaining = plan(spec, state);
  if (remaining.length > 0) {
    yield* Effect.fail(new DriftError({ steps: remaining.map((step) => formatStep(step)) }));
  }
});

const configure = Effect.fn("BuildVolume.configure")(function* (context: Configuration) {
  const { spec, mounted } = context;
  const steps = plan(spec, mounted);
  if (steps.length > 0) {
    yield* Effect.forEach(
      steps,
      (step) =>
        Console.log(`build-volume: ${formatStep(step)}`).pipe(
          Effect.andThen(configureStep(step, context)),
        ),
      { discard: true },
    );
    yield* verify(spec, yield* inspect(spec, true, mounted));
  }
});

const reconcile = Effect.fn("BuildVolume.reconcile")(function* (
  spec: VolumeSpec,
  initial: VolumeState,
) {
  const created =
    initial._tag === "Absent"
      ? yield* inspect(spec, true, yield* create(spec, initial.container))
      : initial;
  if (created._tag === "Unmounted") {
    yield* mount(spec, created);
  }
  const mounted = created._tag === "Unmounted" ? yield* inspect(spec, true, created) : created;
  if (mounted._tag !== "Mounted") {
    yield* verify(spec, mounted);
    return;
  }
  yield* configure({ spec, mounted });
});

const report = Effect.fn("BuildVolume.report")(function* (
  spec: VolumeSpec,
  steps: readonly PlanStep[],
) {
  yield* Console.log(`build-volume: planned steps for ${spec.mountPoint}:`);
  yield* Effect.forEach(steps, (step) => Console.log(`  - ${formatStep(step)}`), { discard: true });
});

/** Reconcile the build volume or report just the next phase under dryRun. */
export const ensure = Effect.fn("BuildVolume.ensure")(function* (
  spec: VolumeSpec,
  dryRun: boolean,
) {
  const initial = yield* inspect(spec, !dryRun);
  const steps = plan(spec, initial);
  if (steps.length === 0) {
    yield* Console.log(`build-volume: ${spec.mountPoint} is up to date.`);
    return;
  }
  if (dryRun) {
    yield* report(spec, steps);
    return;
  }
  yield* reconcile(spec, initial);
}, Effect.scoped);

// Only bootstrap may defer a restricted read. Other drift, malformed output,
// identity changes and helper failures with credentials all remain fatal.
export const bootstrap = Effect.fn("BuildVolume.bootstrap")(function* (spec: VolumeSpec) {
  yield* ensure(spec, false).pipe(
    Effect.catchTag("UnverifiedMarker", (failure) =>
      Effect.gen(function* () {
        const authorized = yield* Run.terminal(["/usr/bin/sudo", "-n", "/usr/bin/true"]).pipe(
          Effect.as(true),
          Effect.catchTag("CommandFailedError", (error) =>
            error.exitCode === 1 ? Effect.succeed(false) : Effect.fail(error),
          ),
        );
        if (authorized) {
          yield* Effect.fail(failure);
        }
        const visible = { ...spec, disableFseventsLog: false };
        const state = yield* probe(visible);
        if (
          state._tag !== "Mounted" ||
          state.volumeUUID !== failure.volumeUUID ||
          plan(visible, state).length > 0
        ) {
          yield* Effect.fail(failure);
        }
        yield* Console.warn(
          "build-volume: .fseventsd/no_log remains unverified without cached privileges. Run sudo -v and retry ensure.",
        );
      }),
    ),
  );
});
