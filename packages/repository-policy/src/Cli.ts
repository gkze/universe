import { Argument, Command, Flag } from "effect/cli";
import { affected, lua } from "#Tests";
import { assuranceCommands } from "#AssuranceCli";
import { check } from "#Policy";
import { grammars } from "#Grammars";

const grammarCommand = Command.make(
  "grammars",
  {
    write: Flag.Boolean("write").pipe(Flag.withAlias("w"), Flag.withDefault(false)),
  },
  grammars,
);
const files = Argument.String("files").pipe(Argument.variadic({ min: 1 }));

/** Editors use file diagnostics without loading any local profile. */
export const command = Command.make("repository-policy").pipe(
  Command.withSubcommands([
    grammarCommand,
    ...assuranceCommands,
    Command.make("lua", { files }, ({ files: paths }) => lua(paths)),
    Command.make("affected", { files }, ({ files: paths }) => affected(paths)),
    Command.make("check", { files }, ({ files: paths }) => check(paths, "check")),
    Command.make("packaging", { files }, ({ files: paths }) => check(paths, "packaging")),
    Command.make("diagnose", { files }, ({ files: paths }) => check(paths, "diagnose")),
  ]),
);
