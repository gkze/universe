import { Argument, Command, Flag } from "effect/cli";
import { generate } from "#Generate";

export const command = Command.make(
  "blood-effect",
  {
    header: Argument.String("header"),
    library: Argument.String("library"),
    output: Argument.String("output"),
    check: Flag.Boolean("check").pipe(
      Flag.withAlias("c"),
      Flag.withDefault(false),
      Flag.withDescription("Check the generated source without writing it"),
    ),
  },
  ({ check, ...module }) => generate({ check, modules: [module] }),
).pipe(
  Command.withDescription(
    "Generate a typed Effect service from a Blood C header and shared library",
  ),
);
