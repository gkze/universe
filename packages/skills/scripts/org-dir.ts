#!/usr/bin/env bun
/** Deterministic plumbing CLI for the `org-dir` Agent Skill. */
import * as Script from "@universe/effect-bun/Script";
import { Argument, Command, Flag } from "effect/cli";
import { Console, Effect, FileSystem } from "effect";
import { DEFAULT_DEPTH, RECORDS_DEFAULT } from "#org-dir-rules";
import { expandHome, guardRoot } from "#org-dir-guard";
import { printHeader, runInventory } from "#org-dir-scan";
import { runDupes, runVersions } from "#org-dir-dupes";
import { runApply } from "#org-dir-plan";
import { runVerify } from "#org-dir-verify";

const targetArg = Argument.String("target").pipe(
  Argument.withDescription("Directory to organize (required; no default)."),
);

const readOnlyFlags = {
  allowSynced: Flag.Boolean("allow-synced").pipe(
    Flag.withDefault(false),
    Flag.withDescription("Override the cloud-sync refusal."),
  ),
  records: Flag.String("records").pipe(
    Flag.withDefault(RECORDS_DEFAULT),
    Flag.withDescription("Records directory inside target (default .org-dir)."),
  ),
};

const sharedFlags = {
  allowProject: Flag.Boolean("allow-project").pipe(
    Flag.withDefault(false),
    Flag.withDescription("Override the git/project refusal."),
  ),
  ...readOnlyFlags,
};

const guardCmd = Command.make(
  "guard",
  { target: targetArg, ...sharedFlags },
  Effect.fn(function* ({ target, records, allowSynced, allowProject }) {
    const { root, warnings } = yield* guardRoot(target, { allowProject, allowSynced, records });
    yield* printHeader(root, records, warnings);
    yield* Console.log("ok: safe to organize");
  }),
).pipe(Command.withDescription("Validate that a target directory is safe to organize."));

const inventoryCmd = Command.make(
  "inventory",
  {
    depth: Flag.Int("depth").pipe(
      Flag.withDefault(DEFAULT_DEPTH),
      Flag.withDescription("Folder tree depth to display (default 2)."),
    ),
    target: targetArg,
    ...sharedFlags,
  },
  Effect.fn(function* ({ target, records, allowSynced, allowProject, depth }) {
    const { root, warnings } = yield* guardRoot(target, { allowProject, allowSynced, records });
    yield* printHeader(root, records, warnings);
    yield* runInventory(root, records, depth);
  }),
).pipe(Command.withDescription("Report entries, folder tree, loose files, and extension counts."));

const dupesCmd = Command.make(
  "dupes",
  {
    includeRecords: Flag.Boolean("include-records").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Include the records directory in the scan."),
    ),
    minSize: Flag.Int("min-size").pipe(
      Flag.withDefault(1),
      Flag.withDescription("Minimum file size in bytes (default 1)."),
    ),
    target: targetArg,
    ...readOnlyFlags,
  },
  Effect.fn(function* ({ target, records, allowSynced, minSize, includeRecords }) {
    const { root } = yield* guardRoot(target, { allowProject: true, allowSynced, records });
    yield* runDupes({ includeRecords, minSize, records, root });
  }),
).pipe(Command.withDescription("Find byte-identical duplicate groups by size and SHA-256."));

const versionsCmd = Command.make(
  "versions",
  {
    includeRecords: Flag.Boolean("include-records").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Include the records directory in the scan."),
    ),
    target: targetArg,
    ...readOnlyFlags,
  },
  Effect.fn(function* ({ target, records, allowSynced, includeRecords }) {
    const { root } = yield* guardRoot(target, { allowProject: true, allowSynced, records });
    yield* runVersions(root, records, includeRecords);
  }),
).pipe(Command.withDescription("Report same-name, differing-byte version clusters."));

const applyCmd = Command.make(
  "apply",
  {
    plan: Flag.String("plan").pipe(Flag.withDescription("Path to moves.tsv plan file.")),
    target: targetArg,
    yes: Flag.Boolean("yes").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Actually modify the filesystem (default is dry run)."),
    ),
    ...sharedFlags,
  },
  Effect.fn(function* ({ target, records, allowSynced, allowProject, plan, yes }) {
    const { root, warnings } = yield* guardRoot(target, { allowProject, allowSynced, records });
    yield* printHeader(root, records, warnings);
    yield* runApply({ planPath: plan, records, root, yes });
  }),
).pipe(Command.withDescription("Validate and optionally execute a moves.tsv plan."));

const verifyCmd = Command.make(
  "verify",
  {
    plan: Flag.String("plan").pipe(Flag.withDescription("Path to moves.tsv plan file.")),
    target: targetArg,
  },
  Effect.fn(function* ({ target, plan }) {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.realPath(yield* expandHome(target));
    yield* runVerify(root, plan);
  }),
).pipe(Command.withDescription("Reconcile an executed plan log against the filesystem."));

const command = Command.make("org-dir").pipe(
  Command.withDescription("Deterministic plumbing for the org-dir skill."),
  Command.withSubcommands([guardCmd, inventoryCmd, dupesCmd, versionsCmd, applyCmd, verifyCmd]),
);

Script.main(import.meta, command);
