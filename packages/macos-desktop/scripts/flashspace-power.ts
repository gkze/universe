#!/usr/bin/env bun
/**
 * Run FlashSpace only on battery power. Listens to macOS power-source changes
 * via `pmset -g pslog` (event-driven through IOPSNotificationCreateRunLoopSource,
 * no polling): launches FlashSpace when unplugged, and quits it while unhiding
 * all apps when plugged into AC power.
 *
 * Usage: flashspace-power.ts
 */
import * as Script from "@universe/effect-bun/Script";
import * as Subprocess from "@universe/effect-bun/Subprocess";
import { Console, Effect, Option, Stream } from "effect";
import { ChildProcess } from "effect/process";
import { Command } from "effect/cli";
import { quitIfRunning } from "#lib/macos";

const bundleId = "pl.wojciechkulik.FlashSpace";
const pmsetArgv: Subprocess.Argv = ["pmset", "-g", "pslog"];

/** Whether the Mac is currently drawing from AC or battery power. */
export type PowerSource = "ac" | "battery";

/**
 * Parse a `pmset -g pslog` line into a power source, ignoring status lines.
 * @param line - One line of `pmset -g pslog` stdout.
 * @returns The parsed power source, or none if the line is not a header.
 */
export const parsePowerSource = (line: string): Option.Option<PowerSource> => {
  const trimmed = line.trim();
  if (trimmed === "Now drawing from 'AC Power'") {
    return Option.some("ac");
  }
  if (trimmed === "Now drawing from 'Battery Power'") {
    return Option.some("battery");
  }
  return Option.none();
};

const unhideApps =
  'tell application "System Events" to set visible of every process whose background only is false to true';

/**
 * Commands to apply when transitioning to `source`.
 * @param source - The new power source.
 * @returns Each command's argv in execution order.
 */
export const plan = (source: PowerSource): readonly Subprocess.Argv[] =>
  source === "battery"
    ? [["open", "-b", bundleId]]
    : [quitIfRunning(bundleId), ["osascript", "-e", unhideApps]];

const apply = (source: PowerSource) =>
  Effect.forEach(plan(source), (argv) =>
    Subprocess.run(argv).pipe(
      Effect.catch((error) => Console.error(`flashspace-power: ${error.message}`)),
    ),
  );

const watch = Effect.scoped(
  Effect.gen(function* () {
    const handle = yield* ChildProcess.make("pmset", ["-g", "pslog"], {
      stdin: "ignore",
      stderr: "inherit",
    });
    yield* handle.stdout.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.map(parsePowerSource),
      Stream.filter(Option.isSome),
      Stream.map((opt) => opt.value),
      Stream.changes,
      Stream.runForEach(apply),
    );
    const exitCode = yield* handle.exitCode;
    if (exitCode !== 0) {
      yield* Effect.fail(new Subprocess.ExitError({ argv: pmsetArgv, exitCode }));
    }
  }),
);

const command = Command.make("flashspace-power", {}, () => watch).pipe(
  Command.withDescription("Run FlashSpace on battery power and quit it on AC power"),
);

Script.main(import.meta, command);
