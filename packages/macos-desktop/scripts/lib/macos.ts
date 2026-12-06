/** Shared macOS helpers for `packages/macos-desktop` scripts. */
import * as Subprocess from "@universe/effect-bun/Subprocess";
import { Console, Effect } from "effect";

/**
 * AppleScript command that quits an app only if it is already running (avoiding
 * launching it just to quit).
 * @param bundleId - The application's CFBundleIdentifier.
 * @returns The `osascript` argv.
 */
export const quitIfRunning = (bundleId: string): Subprocess.Argv => [
  "osascript",
  "-e",
  `if application id "${bundleId}" is running then tell application id "${bundleId}" to quit`,
];

/**
 * Run a command under `sudo`, logging the command with `label` first.
 * @param label - Script name prefix for stdout logging.
 * @param argv - Command argv (without `sudo`).
 */
export const sudo = Effect.fn("macos.sudo")(function* (label: string, argv: Subprocess.Argv) {
  yield* Console.log(`${label}: sudo ${argv.join(" ")}`);
  yield* Subprocess.run(["sudo", ...argv]);
});
