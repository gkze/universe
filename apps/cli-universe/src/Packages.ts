/**
 * Every workspace package's `./Cli` command, in the order `universe` lists
 * them.
 */
/* oxlint-disable import/max-dependencies -- This registry mounts every package CLI. */
import { command as antfly } from "@universe/antfly/Cli";
import { command as appearance } from "@universe/appearance/Cli";
import { command as bloodEffect } from "@universe/blood-effect/Cli";
import { command as buildVolume } from "@universe/build-volume/Cli";
import { command as hyperjumpEffect } from "@universe/hyperjump-effect/Cli";
import { command as isomer } from "@universe/isomer/Cli";
import { command as macosDesktop } from "@universe/macos-desktop/Cli";
import { command as meerkat } from "@universe/meerkat/Cli";
import { command as openapiBlood } from "@universe/openapi-blood/Cli";
import { command as oxlintEffect } from "@universe/oxlint-effect/Cli";
import { command as policy } from "@universe/repository-policy/Cli";
import { command as rex } from "@universe/rex/Cli";
import { command as schemaCodegen } from "@universe/schema-codegen/Cli";
import { command as shell } from "@universe/shell/Cli";
import { command as tsrsEffect } from "@universe/tsrs-effect/Cli";
import { command as xcode } from "@universe/xcode/Cli";
import { command as xdg } from "@universe/xdg/Cli";
/* oxlint-enable import/max-dependencies */

/** The package commands `universe` mounts. */
export const commands = [
  antfly,
  appearance,
  bloodEffect,
  buildVolume,
  hyperjumpEffect,
  isomer,
  macosDesktop,
  meerkat,
  openapiBlood,
  oxlintEffect,
  policy,
  rex,
  schemaCodegen,
  shell,
  tsrsEffect,
  xcode,
  xdg,
] as const;
