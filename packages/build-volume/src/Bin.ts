#!/usr/bin/env bun
/**
 * Standalone executable entrypoint for `@universe/build-volume`.
 */
import * as Script from "@universe/effect-bun/Script";
import { command } from "#Cli";

Script.main(import.meta, command);
