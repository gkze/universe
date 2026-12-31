/**
 * Declare the skills package (independently deployable skill files and scripts)
 * for the Isomer planner.
 */
import { Files } from "@universe/isomer";

export const files = Files.workspace("files");
export const packageManifest = Files.source("package.json");
export const scripts = Files.workspace("scripts");
