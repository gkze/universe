/**
 * Name this Mac everywhere macOS keeps a name: the computer name (Sharing,
 * AirDrop), the Bonjour name (<name>.local), the Unix hostname (`hostname`,
 * shell prompts, SSH) and the SMB NetBIOS name. Safe to repeat: it reads each
 * name first and asks for sudo only when one differs.
 *
 * Usage: universe macos-desktop hostname <name>
 */
import { Argument, Command } from "effect/cli";
import { Array, Effect, Option, Record, Result, Schema, String, identity } from "effect";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { sudo } from "#Macos";

/** One place macOS keeps a name. */
type Store = {
  /** Prints the name; fails while it is unset. */
  readonly read: readonly [string, ...string[]];
  /** Sets the name, under sudo. */
  readonly write: (name: string) => readonly [string, ...string[]];
  /** The form the store keeps a name in. */
  readonly stored: (name: string) => string;
};

const scutil = (key: string): Store => ({
  read: ["scutil", "--get", key],
  write: (name) => ["scutil", "--set", key, name],
  stored: identity,
});

const smbPlist = "/Library/Preferences/SystemConfiguration/com.apple.smb.server";

const stores = {
  ComputerName: scutil("ComputerName"),
  LocalHostName: scutil("LocalHostName"),
  HostName: scutil("HostName"),
  // NetBIOS names are case-insensitive; macOS stores them uppercased.
  NetBIOSName: {
    read: ["defaults", "read", smbPlist, "NetBIOSName"],
    write: (name) => ["defaults", "write", smbPlist, "NetBIOSName", "-string", name],
    stored: String.toUpperCase,
  },
} as const satisfies Record<string, Store>;

/**
 * After a rename: drop cached lookups of the old names, re-announce over
 * Bonjour.
 */
const refresh: readonly (readonly [string, ...string[]])[] = [
  ["dscacheutil", "-flushcache"],
  ["killall", "-HUP", "mDNSResponder"],
];

/** The name each store has now, if it has one. */
export type Names = Readonly<Record<keyof typeof stores, Option.Option<string>>>;

/**
 * A name every store accepts: one DNS label, within NetBIOS's 15 characters.
 */
export const Name = Schema.String.pipe(
  Schema.check(
    Schema.isPattern(/^[a-z0-9](?:[a-z0-9-]{0,13}[a-z0-9])?$/iu, {
      message: "Expected letters, digits and inner hyphens: at most 15 (NetBIOS's limit)",
    }),
  ),
);

/**
 * The commands that make `current` match `name`, to run under sudo in order:
 * one per store that differs, then {@link refresh}. None when all match.
 * @param current - The names macOS has now.
 * @param name - The name to set everywhere.
 * @returns Each command's argv.
 */
export const plan = (current: Names, name: string): readonly (readonly [string, ...string[]])[] =>
  Array.match(
    Array.filterMap(Record.toEntries(stores), ([key, { stored, write }]) =>
      Option.exists(current[key], (now) => stored(now) === stored(name))
        ? Result.failVoid
        : Result.succeed(write(stored(name))),
    ),
    {
      onEmpty: Array.empty<readonly [string, ...string[]]>,
      onNonEmpty: (writes) => [...writes, ...refresh],
    },
  );

/** Read every macOS name store in parallel, returning none for unset stores. */
export const readNames = Effect.all(
  Record.map(stores, ({ read }) =>
    Run.text(ChildProcess.make(read[0], read.slice(1), { extendEnv: true, stdin: "ignore" }), {
      trim: false,
    }).pipe(
      Effect.map((value) => Option.some(String.trim(value))),
      Effect.catchTag("CommandFailedError", (error) =>
        error.kind === "nonZero" ? Effect.succeed(Option.none<string>()) : Effect.fail(error),
      ),
    ),
  ),
  { concurrency: "unbounded" },
);

export const command = Command.make(
  "hostname",
  {
    name: Argument.String("name").pipe(
      Argument.withDescription("The name to set everywhere"),
      Argument.withSchema(Name),
    ),
  },
  ({ name }) =>
    readNames.pipe(
      Effect.flatMap((current) =>
        Effect.forEach(plan(current, name), (argv) => sudo("hostname", argv), { discard: true }),
      ),
    ),
).pipe(Command.withDescription("Name this Mac everywhere macOS keeps a name"));
