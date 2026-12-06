/**
 * Composable `effect/cli` command for `@universe/meerkat`.
 */
import { Command, Flag } from "effect/cli";
import { buildMeerkat, testMeerkat } from "#Build";

const buildCommand = Command.make(
  "build",
  {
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

const testCommand = Command.make("test", {}, () => testMeerkat()).pipe(
  Command.withDescription("Run Meerkat's Rust clippy/tests and Swift test suites"),
);

/** Root `meerkat` command, mountable in `@universe/cli` or run standalone. */
export const command = Command.make("meerkat").pipe(
  Command.withDescription("Build, install, and test the Meerkat macOS package"),
  Command.withSubcommands([buildCommand, testCommand]),
);
