#!/usr/bin/env bun
/**
 * Executable entrypoint for the `universe` CLI.
 */
import * as Script from "effected/bun/runtime";
import { command } from "#index";

Script.main(import.meta, command);
