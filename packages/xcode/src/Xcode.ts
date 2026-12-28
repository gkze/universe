/**
 * Finish what installing Xcode from the App Store leaves undone, so
 * command-line builds work without ever opening Xcode: select it as the
 * active developer directory, accept its license, run its first-launch setup
 * and download the iOS platform. Safe to repeat: it checks every step first
 * and asks for sudo only for one that is needed. Does nothing until Xcode is
 * installed.
 *
 * Usage: universe xcode setup
 */
import { Console, Effect, FileSystem, Option, Schema, String } from "effect";
import { ChildProcess } from "effect/process";
import { Command } from "effect/cli";
import { Run } from "effected/commands/Run";

/** Where the App Store installs Xcode. */
export const app = "/Applications/Xcode.app";

/** Xcode's developer directory, which `xcode-select` selects. */
export const developerDir = `${app}/Contents/Developer`;

/** What the steps check. */
export type State = {
  /** The active developer directory (`xcode-select -p`), if any. */
  readonly selected: Option.Option<string>;
  /** Whether Xcode's license is accepted. */
  readonly licensed: boolean;
  /** Whether Xcode's first-launch setup has run. */
  readonly launched: boolean;
  /** Platforms with an available simulator runtime. */
  readonly platforms: ReadonlySet<string>;
};

/** One thing Xcode needs, and the command that provides it. */
type Step = {
  readonly done: (state: State) => boolean;
  readonly argv: readonly [string, ...string[]];
};

/** In order: the license and first launch run whatever Xcode is selected. */
const steps: readonly Step[] = [
  {
    done: ({ selected }) => Option.exists(selected, (dir) => dir === developerDir),
    argv: ["sudo", "xcode-select", "--switch", developerDir],
  },
  { done: ({ licensed }) => licensed, argv: ["sudo", "xcodebuild", "-license", "accept"] },
  { done: ({ launched }) => launched, argv: ["sudo", "xcodebuild", "-runFirstLaunch"] },
  {
    done: ({ platforms }) => platforms.has("iOS"),
    argv: ["xcodebuild", "-downloadPlatform", "iOS"],
  },
];

/**
 * The commands that finish setting Xcode up, in order: one per step not yet
 * done. None when all are.
 * @param state - What the Mac has now.
 * @returns Each command's argv.
 */
export const plan = (state: State): readonly (readonly [string, ...string[]])[] =>
  steps.filter(({ done }) => !done(state)).map(({ argv }) => argv);

/** One simulator runtime, as far as it's read. */
const Runtime = Schema.Struct({ platform: Schema.String, isAvailable: Schema.Boolean });

/** What `xcrun simctl list runtimes --json` prints. */
export const Runtimes = Schema.fromJsonString(Schema.Struct({ runtimes: Schema.Array(Runtime) }));

/**
 * The platforms with a runtime that's available.
 * @param listing - The decoded runtime list.
 * @returns Their platform names.
 */
export const available = (listing: typeof Runtimes.Type): ReadonlySet<string> =>
  new Set(
    listing.runtimes.filter(({ isAvailable }) => isAvailable).map(({ platform }) => platform),
  );

// Checks run against Xcode by DEVELOPER_DIR, so they hold before it's selected.
const options = { env: { DEVELOPER_DIR: developerDir } };
// A caller's override can mask the system selection or redirect the download.
const systemSelection = { env: { DEVELOPER_DIR: undefined } };

const succeeds = (argv: readonly [string, ...string[]]) =>
  Run.text(
    ChildProcess.make(argv[0], argv.slice(1), { extendEnv: true, stdin: "ignore", ...options }),
    { trim: false },
  ).pipe(
    Effect.as(true),
    Effect.catchTag("CommandFailedError", (error) =>
      error.kind === "nonZero" ? Effect.succeed(false) : Effect.fail(error),
    ),
  );

const noPlatforms: ReadonlySet<string> = new Set();

const platforms = Run.text(
  ChildProcess.make("xcrun", ["simctl", "list", "runtimes", "--json"], {
    extendEnv: true,
    stdin: "ignore",
    ...options,
  }),
  { trim: false },
).pipe(
  Effect.flatMap(Schema.decodeUnknownEffect(Runtimes)),
  Effect.map(available),
  Effect.catchTag("CommandFailedError", (error) =>
    error.kind === "nonZero" ? Effect.succeed(noPlatforms) : Effect.fail(error),
  ),
);

/** Probe the current Xcode setup state in parallel. */
export const readState = Effect.all(
  {
    selected: Run.text(
      ChildProcess.make("xcode-select", ["--print-path"], {
        extendEnv: true,
        stdin: "ignore",
        ...systemSelection,
      }),
      { trim: false },
    ).pipe(
      Effect.map((value) => Option.some(String.trim(value))),
      Effect.catchTag("CommandFailedError", (error) =>
        error.kind === "nonZero" ? Effect.succeed(Option.none<string>()) : Effect.fail(error),
      ),
    ),
    licensed: succeeds(["xcodebuild", "-license", "check"]),
    launched: succeeds(["xcodebuild", "-checkFirstLaunchStatus"]),
    platforms,
  },
  { concurrency: "unbounded" },
);

const run = (argv: readonly [string, ...string[]]) =>
  Console.log(`xcode: ${argv.join(" ")}`).pipe(Effect.andThen(Run.terminal(argv, systemSelection)));

/**
 * Finish Xcode setup when `appPath` is installed, or log and short-circuit
 * otherwise.
 */
export const setup = Effect.fn("setup")(function* (appPath: string = app) {
  const fs = yield* FileSystem.FileSystem;
  if (yield* fs.exists(appPath)) {
    const state = yield* readState;
    yield* Effect.forEach(plan(state), run, { discard: true });
  } else {
    yield* Console.log(`xcode: ${appPath} isn't installed yet; nothing to set up`);
  }
});

export const command = Command.make("setup", {}, () => setup()).pipe(
  Command.withDescription("Select Xcode, accept its license and finish its setup"),
);
