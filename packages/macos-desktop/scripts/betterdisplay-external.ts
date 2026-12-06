#!/usr/bin/env bun
/**
 * Run BetterDisplay only when an external display is attached. display-notify
 * runs this at login and on each display topology change, appending `external`
 * or `builtin` as the argument: launches BetterDisplay on `external` and quits
 * it if running on `builtin`.
 *
 * Usage: betterdisplay-external.ts <builtin|external>
 */
import * as Script from "@universe/effect-bun/Script";
import * as Subprocess from "@universe/effect-bun/Subprocess";
import { Argument, Command } from "effect/cli";
import { Effect } from "effect";
import { quitIfRunning } from "#lib/macos";

const bundleId = "pro.betterdisplay.BetterDisplay";

/** Display topology states reported by `display-notify`. */
export const displayStates = ["builtin", "external"] as const;

/** Whether an external display is currently attached. */
export type DisplayState = (typeof displayStates)[number];

/**
 * Commands to apply when transitioning to `state`.
 * @param state - The new display state.
 * @returns Each command's argv in execution order.
 */
export const plan = (state: DisplayState): readonly Subprocess.Argv[] =>
  state === "external" ? [["open", "-b", bundleId]] : [quitIfRunning(bundleId)];

const apply = (state: DisplayState) => Effect.forEach(plan(state), (argv) => Subprocess.run(argv));

const command = Command.make(
  "betterdisplay-external",
  {
    state: Argument.Literals("state", displayStates).pipe(
      Argument.withDescription("The display state reported by display-notify"),
    ),
  },
  ({ state }) => apply(state),
).pipe(
  Command.withDescription(
    "Launch BetterDisplay when an external display is attached and quit it otherwise",
  ),
);

Script.main(import.meta, command);
