#!/usr/bin/env bun
/**
 * Start the Isomer command with Effected’s Bun runtime. The standalone CLI
 * and mise tasks use the same command tree that Cli exposes to Universe.
 */
import * as Script from "effected/bun/runtime";
import { command } from "#Cli";

Script.main(import.meta, command);
