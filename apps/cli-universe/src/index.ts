/**
 * Top-level `universe` CLI compositor: mounts each workspace package's
 * exported `./Cli` Effect command as a subcommand.
 */
import { Command } from "effect/cli";
import { command as buildVolumeCommand } from "@universe/build-volume/Cli";
import { command as meerkatCommand } from "@universe/meerkat/Cli";
import { command as syncBinsCommand } from "#WorkspaceBins";

/** Root `universe` command composing all package CLIs. */
export const command = Command.make("universe").pipe(
  Command.withDescription("Universe machine and workspace automation CLI"),
  Command.withSubcommands([buildVolumeCommand, meerkatCommand, syncBinsCommand]),
);
