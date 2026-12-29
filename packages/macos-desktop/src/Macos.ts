/**
 * Shared macOS helpers for `packages/macos-desktop`.
 */
import { Console, Effect } from "effect";
import { Run } from "effected/commands/Run";

/**
 * Run a command under `sudo`, logging the command with `label` first.
 * @param label - Script name prefix for stdout logging.
 * @param argv - Command argv (without `sudo`).
 */
export const sudo = Effect.fn("macos.sudo")(function* (
  label: string,
  argv: readonly [string, ...string[]],
) {
  yield* Console.log(`${label}: sudo ${argv.join(" ")}`);
  yield* Run.terminal(["sudo", ...argv]);
});
