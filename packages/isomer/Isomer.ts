/**
 * Select the native bootstrap and its binding projection through public goals.
 * The loader needs neither the generated TypeScript modules nor a running engine.
 */
import { bootstrap } from "@universe/isomer/Bootstrap";

export const build = bootstrap("build");
export const bindings = bootstrap("bindings");
