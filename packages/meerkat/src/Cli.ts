/**
 * Composable `effect/cli` command for `@universe/meerkat`.
 */
import { Command, Flag } from "effect/cli";
import { buildMeerkat, testMeerkat } from "#Native";
import { Option } from "effect";
import { bundleEffect } from "#EffectBundle";
import { planRelease } from "#Build";

const buildCommand = Command.make(
  "build",
  {
    assembleOnly: Flag.Boolean("assemble-only").pipe(
      Flag.withAlias("a"),
      Flag.withDescription("Stop before signing. Requires a fresh --output directory."),
      Flag.withDefault(false),
    ),
    output: Flag.String("output").pipe(
      Flag.withAlias("o"),
      Flag.withDescription("New app path for --assemble-only"),
      Flag.optional,
    ),
    install: Flag.Boolean("install").pipe(
      Flag.withAlias("i"),
      Flag.withDescription("Install Meerkat.app and register the LaunchAgent"),
      Flag.withDefault(false),
    ),
    identity: Flag.String("identity").pipe(
      Flag.withAlias("s"),
      Flag.withDescription("Code signing identity (or '-' for ad-hoc)"),
      Flag.optional,
    ),
    installDestination: Flag.String("install-destination").pipe(
      Flag.withAlias("d"),
      Flag.withDescription("Destination path for --install (e.g. ~/Applications/Meerkat.app)"),
      Flag.optional,
    ),
  },
  (opts) => buildMeerkat(opts),
).pipe(Command.withDescription("Build, assemble, sign, and optionally install Meerkat.app"));

const testCommand = Command.make("test", {}, () => testMeerkat).pipe(
  Command.withDescription(
    "Run Meerkat's Swift tests against the release runtime and staged lint tools",
  ),
);

const planCommand = Command.make("plan", {}, () => planRelease()).pipe(
  Command.withDescription("Print the Meerkat release decision for GitHub Actions"),
);

const bundleEffectCommand = Command.make(
  "bundle-effect",
  {
    check: Flag.Boolean("check").pipe(
      Flag.withAlias("c"),
      Flag.withDescription("Fail on drift without writing"),
      Flag.withDefault(false),
    ),
  },
  ({ check }) => bundleEffect(check),
).pipe(
  Command.withDescription(
    "Bundle effect into Meerkat's embedded runtime module and ambient declarations",
  ),
);

const releaseBuild = buildMeerkat(
  {
    identity: Option.none(),
    install: false,
    installDestination: Option.none(),
    assembleOnly: false,
    output: Option.none(),
  },
  true,
);

const releaseCommand = Command.make("release", {}, () => releaseBuild).pipe(
  Command.withDescription("Build, sign, notarize, staple and archive Meerkat.app"),
);

/** Root `meerkat` command, mountable in `@universe/cli` or run standalone. */
export const command = Command.make("meerkat").pipe(
  Command.withDescription("Build, install, and test the Meerkat macOS package"),
  Command.withSubcommands([
    buildCommand,
    bundleEffectCommand,
    testCommand,
    planCommand,
    releaseCommand,
  ]),
);
