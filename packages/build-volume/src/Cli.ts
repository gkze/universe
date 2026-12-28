/**
 * Composable `effect/cli` command for `@universe/build-volume`.
 */
import { Command, Flag } from "effect/cli";
import { Config, Console, Effect, Schema } from "effect";
import { DriftError, VolumeName } from "#Schema";
import { bootstrap, ensure, probe } from "#Volume";
import { formatStep, plan } from "#Plan";
import type { VolumeSpec } from "#Schema";
import { installHelper } from "#Helper";

const jsonIndent = 2;

const nameFlag = Flag.String("name").pipe(
  Flag.withAlias("n"),
  Flag.withDefault("Build"),
  Flag.withDescription("APFS volume name"),
);

const caseSensitiveFlag = Flag.Boolean("case-sensitive").pipe(
  Flag.withAlias("c"),
  Flag.withDefault(true),
  Flag.withDescription("Use Case-Sensitive APFS (APFSX)"),
);

const disableFseventsLogFlag = Flag.Boolean("disable-fsevents-log").pipe(
  Flag.withAlias("f"),
  Flag.withDefault(true),
  Flag.withDescription("Create .fseventsd/no_log to silence fseventsd on the volume"),
);

// `-H` avoids colliding with effect/cli's built-in `-h`/`--help` global flag.
const hiddenFlag = Flag.Boolean("hidden").pipe(
  Flag.withAlias("H"),
  Flag.withDefault(true),
  Flag.withDescription("Hide the volume from Finder/Desktop via UF_HIDDEN"),
);

const dryRunFlag = Flag.Boolean("dry-run").pipe(
  Flag.withAlias("d"),
  Flag.withDefault(false),
  Flag.withDescription("Print planned mutations without modifying the volume"),
);

const jsonFlag = Flag.Boolean("json").pipe(
  Flag.withAlias("j"),
  Flag.withDefault(false),
  Flag.withDescription("Emit machine-readable JSON status"),
);

const specFlags = {
  name: nameFlag,
  caseSensitive: caseSensitiveFlag,
  disableFseventsLog: disableFseventsLogFlag,
  hidden: hiddenFlag,
};

const decodeVolumeName = Schema.decodeUnknownEffect(VolumeName);

const resolveSpec = Effect.fn("BuildVolume.resolveSpec")(function* (opts: {
  readonly name: string;
  readonly caseSensitive: boolean;
  readonly disableFseventsLog: boolean;
  readonly hidden: boolean;
}) {
  const name = yield* decodeVolumeName(opts.name);
  const owner = yield* Config.String("USER");
  const spec: VolumeSpec = {
    name,
    mountPoint: `/Volumes/${name}`,
    caseSensitive: opts.caseSensitive,
    disableFseventsLog: opts.disableFseventsLog,
    hidden: opts.hidden,
    owner,
  };
  return spec;
});

const statusCommand = Command.make(
  "status",
  {
    ...specFlags,
    json: jsonFlag,
  },
  (opts) =>
    Effect.gen(function* () {
      const spec = yield* resolveSpec(opts);
      const state = yield* probe(spec);
      const pending = plan(spec, state);
      if (opts.json) {
        yield* Console.log(
          JSON.stringify(
            { spec, state, pending: pending.map((step) => formatStep(step)) },
            undefined,
            jsonIndent,
          ),
        );
      } else if (pending.length === 0) {
        yield* Console.log(`build-volume: ${spec.mountPoint} is converged (${state.container}).`);
      } else {
        yield* Console.log(
          `build-volume: ${spec.mountPoint} has ${String(pending.length)} pending steps:`,
        );
        yield* Effect.forEach(pending, (step) => Console.log(`  - ${formatStep(step)}`), {
          discard: true,
        });
      }
      if (pending.length > 0) {
        yield* Effect.fail(new DriftError({ steps: pending.map((step) => formatStep(step)) }));
      }
    }),
).pipe(Command.withDescription("Check whether the build APFS volume matches its declared state"));

const ensureCommand = Command.make(
  "ensure",
  {
    ...specFlags,
    dryRun: dryRunFlag,
  },
  (opts) =>
    Effect.gen(function* () {
      const spec = yield* resolveSpec(opts);
      yield* ensure(spec, opts.dryRun);
    }),
).pipe(Command.withDescription("Idempotently create and configure the build APFS volume"));

/**
 * Root `build-volume` command, mountable in `@universe/cli` or run standalone.
 */
export const command = Command.make("build-volume").pipe(
  Command.withDescription("Manage the macOS non-indexed Case-Sensitive APFS build volume"),
  Command.withSubcommands([
    statusCommand,
    ensureCommand,
    Command.make("bootstrap", specFlags, (opts) =>
      resolveSpec(opts).pipe(Effect.flatMap(bootstrap)),
    ),
    Command.make("install-helper", {}, () => installHelper),
  ]),
);
