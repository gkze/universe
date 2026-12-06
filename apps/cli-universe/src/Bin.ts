#!/usr/bin/env bun
/**
 * Executable entrypoint for the `universe` CLI.
 */
import * as Script from "@universe/effect-bun/Script";
import { command } from "#index";

Script.main(import.meta, command);
