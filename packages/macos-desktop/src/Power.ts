/**
 * Apply macOS power management settings via `pmset`. Safe to repeat: reads
 * `pmset -g custom` first (no sudo) and escalates only when a setting differs,
 * skipping battery settings on desktop Macs without a battery section.
 *
 * Usage: universe macos-desktop power
 */
import { Array, Effect, Filter, Option, Record } from "effect";
import { ChildProcess } from "effect/process";
import { Command } from "effect/cli";
import { Run } from "effected/commands/Run";
import { sudo } from "#Macos";

/** Power source sections reported by `pmset -g custom`. */
export type PowerSource = "battery" | "ac";

/** Key/value pairs inside one `pmset -g custom` section. */
export type PowerSettings = Readonly<Record<string, string>>;

/** Parsed `pmset -g custom` output keyed by power source. */
export type CustomPower = Readonly<Partial<Record<PowerSource, PowerSettings>>>;

const sectionHeader: Readonly<Record<string, PowerSource>> = {
  "Battery Power:": "battery",
  "AC Power:": "ac",
};

const pmsetFlag: Readonly<Record<PowerSource, string>> = {
  battery: "-b",
  ac: "-c",
};

const settingLine = /^(?<key>.+?)\s+(?<value>\S+)$/u;

/**
 * Desired power management settings per source:
 * - `powermode = 0` on battery: Low Power Mode off, so the Mac keeps full
 *   performance unplugged.
 * - `powernap = 0` on battery: avoid background wakeups during sleep.
 */
export const desired: CustomPower = {
  battery: {
    powermode: "0",
    powernap: "0",
  },
};

type ParseAcc = {
  readonly section: Option.Option<PowerSource>;
  readonly result: CustomPower;
};

const addEntry = (acc: ParseAcc, section: PowerSource, line: string): ParseAcc =>
  Option.gen(function* () {
    const groups = yield* Option.fromUndefinedOr(settingLine.exec(line)?.groups);
    const key = yield* Option.fromUndefinedOr(groups["key"]);
    const value = yield* Option.fromUndefinedOr(groups["value"]);
    return {
      section: Option.some(section),
      result: { ...acc.result, [section]: { ...acc.result[section], [key]: value } },
    };
  }).pipe(Option.getOrElse(() => acc));

const parseLine = (acc: ParseAcc, rawLine: string): ParseAcc => {
  const trimmed = rawLine.trim();
  if (trimmed.endsWith(":")) {
    return Option.match(Record.get(sectionHeader, trimmed), {
      onNone: () => ({ section: Option.none(), result: acc.result }),
      onSome: (section) => ({
        section: Option.some(section),
        result: { ...acc.result, [section]: acc.result[section] ?? {} },
      }),
    });
  }
  if (trimmed.length === 0) {
    return acc;
  }
  return Option.match(acc.section, {
    onNone: () => acc,
    onSome: (section) => addEntry(acc, section, trimmed),
  });
};

const emptyAcc: ParseAcc = { section: Option.none(), result: {} };

/**
 * Parse `pmset -g custom` stdout into per-source setting maps.
 * @param stdout - Raw stdout from `pmset -g custom`.
 * @returns Settings grouped by `battery` and/or `ac` section.
 */
export const parseCustom = (stdout: string): CustomPower =>
  Array.reduce(stdout.split(/\r?\n/u), emptyAcc, parseLine).result;

/**
 * Compute the `pmset` commands needed to make `current` match `target`.
 * Returns none when every target setting already matches (or its power source
 * section is absent, e.g. `battery` on a desktop Mac).
 * @param current - Parsed `pmset -g custom` output.
 * @param target - Desired settings per power source.
 * @returns Each `pmset` command's argv (without `sudo`).
 */
export const plan = (
  current: CustomPower,
  target: CustomPower = desired,
): readonly (readonly [string, ...string[]])[] =>
  Array.filterMap(
    Record.toEntries(pmsetFlag),
    Filter.fromPredicateOption(([source, flag]) =>
      Option.gen(function* () {
        const wanted = yield* Option.fromUndefinedOr(target[source]);
        const now = yield* Option.fromUndefinedOr(current[source]);
        const diff = Record.toEntries(wanted).flatMap(([key, value]) =>
          now[key] === value ? [] : [key, value],
        );
        return yield* Option.some<readonly [string, ...string[]]>(["pmset", flag, ...diff]).pipe(
          Option.filter(() => diff.length > 0),
        );
      }),
    ),
  );

/** Read `pmset -g custom` and apply any differing settings under `sudo`. */
export const apply = Effect.fn("apply")(function* (target: CustomPower = desired) {
  const current = parseCustom(
    yield* Run.text(
      ChildProcess.make("pmset", ["-g", "custom"], { extendEnv: true, stdin: "ignore" }),
      { trim: false },
    ),
  );
  yield* Effect.forEach(plan(current, target), (argv) => sudo("power", argv), { discard: true });
});

export const command = Command.make("power", {}, () => apply()).pipe(
  Command.withDescription("Apply macOS power management settings via pmset"),
);
