#!/usr/bin/env bun
/**
 * Standalone executable entrypoint for `@universe/xcode`.
 */
import * as Script from "effected/bun/runtime";
import { command } from "#Cli";

Script.main(import.meta, command);
