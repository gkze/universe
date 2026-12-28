import { Argument, Command } from "effect/cli";
import { Console, Effect } from "effect";
import { bloodProfile, gate, luaProfile, measure } from "#Measurement";
import { autobrainMutation } from "#AutobrainMutation";
import { coverage } from "#Coverage";
import { mutations } from "#Mutations";
import { swiftMutations } from "#SwiftMutations";

const directoryArg = Argument.String("directory");
export const assuranceCommands = [
  Command.make("measure-rust", { directory: directoryArg }, ({ directory }) =>
    measure(directory, "rust"),
  ),
  Command.make("measure-all", { directory: directoryArg }, ({ directory }) =>
    measure(directory, "native"),
  ),
  Command.make("measure", { directory: directoryArg }, ({ directory }) =>
    measure(directory, "standard"),
  ),
  Command.make("coverage-check", {}, () => gate(false)),
  Command.make("coverage-check-all", {}, () => gate(true)),
  Command.make("blood-coverage", {}, () => bloodProfile.pipe(Effect.flatMap(Console.log))),
  Command.make("lua-coverage", {}, () => luaProfile.pipe(Effect.flatMap(Console.log))),
  Command.make("coverage", { directory: directoryArg }, ({ directory }) => coverage(directory)),
  Command.make("autobrain-mutation", {}, () => autobrainMutation()),
  Command.make("mutations", {}, () => mutations()),
  Command.make("swift-mutations", {}, () => swiftMutations()),
] as const;
