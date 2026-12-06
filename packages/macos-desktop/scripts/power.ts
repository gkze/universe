#!/usr/bin/env bun
/**
 * Apply macOS power management settings via `pmset`. Safe to repeat: reads
 * `pmset -g custom` first (no sudo) and escalates only when a setting differs,
 * skipping battery settings on desktop Macs without a battery section.
 *
 * Usage: power.ts
 */
import * as Script from "@universe/effect-bun/Script";
import * as Subprocess from "@universe/effect-bun/Subprocess";
import { Array, Effect, Record } from "effect";
import { Command } from "effect/cli";
import { sudo } from "#lib/macos";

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
 * - `powermode = 1` on battery: Low Power Mode automatically when unplugged
 *   (reverts to `0` / full ProMotion on AC).
 * - `powernap = 0` on battery: avoid background wakeups during sleep.
 */
export const desired: CustomPower = {
  battery: {
    powermode: "1",
    powernap: "0",
  },
};

type ParseAcc = {
  readonly section: PowerSource | undefined;
  readonly result: CustomPower;
};

const addEntry = (acc: ParseAcc, section: PowerSource, line: string): ParseAcc => {
  const groups = settingLine.exec(line)?.groups;
  const key = groups?.["key"];
  const value = groups?.["value"];
  if (key === undefined || value === undefined) {
    return acc;
  }
  return {
    section,
    result: { ...acc.result, [section]: { ...acc.result[section], [key]: value } },
  };
};

const parseLine = (acc: ParseAcc, rawLine: string): ParseAcc => {
  const trimmed = rawLine.trim();
  if (trimmed.endsWith(":")) {
    const nextSection = sectionHeader[trimmed];
    return nextSection === undefined
      ? { section: undefined, result: acc.result }
      : {
          section: nextSection,
          result: { ...acc.result, [nextSection]: acc.result[nextSection] ?? {} },
        };
  }
  return acc.section === undefined || trimmed.length === 0
    ? acc
    : addEntry(acc, acc.section, trimmed);
};

/**
 * Parse `pmset -g custom` stdout into per-source setting maps.
 * @param stdout - Raw stdout from `pmset -g custom`.
 * @returns Settings grouped by `battery` and/or `ac` section.
 */
export const parseCustom = (stdout: string): CustomPower =>
  Array.reduce(stdout.split(/\r?\n/u), { section: undefined, result: {} } as ParseAcc, parseLine)
    .result;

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
): readonly Subprocess.Argv[] =>
  Record.toEntries(pmsetFlag).flatMap(([source, flag]): readonly Subprocess.Argv[] => {
    const wanted = target[source];
    const now = current[source];
    if (wanted === undefined || now === undefined) {
      return [];
    }
    const diff = Record.toEntries(wanted).flatMap(([key, value]) =>
      now[key] === value ? [] : [key, value],
    );
    return diff.length === 0 ? [] : [["pmset", flag, ...diff]];
  });

const command = Command.make("power", {}, () =>
  Subprocess.output(["pmset", "-g", "custom"]).pipe(
    Effect.map(parseCustom),
    Effect.flatMap((current) => Effect.forEach(plan(current), (argv) => sudo("power", argv))),
  ),
).pipe(Command.withDescription("Apply macOS power management settings via pmset"));

Script.main(import.meta, command);
