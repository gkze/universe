/** Shared macOS helpers for `packages/macos-desktop` scripts. */
import * as Subprocess from "@universe/effect-bun/Subprocess";
import { Console, Effect } from "effect";

/**
 * Run a command under `sudo`, logging the command with `label` first.
 * @param label - Script name prefix for stdout logging.
 * @param argv - Command argv (without `sudo`).
 */
export const sudo = Effect.fn("macos.sudo")(function* (label: string, argv: Subprocess.Argv) {
  yield* Console.log(`${label}: sudo ${argv.join(" ")}`);
  yield* Subprocess.run(["sudo", ...argv]);
});
