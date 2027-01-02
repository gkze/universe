import type { FSChange } from "meerkat";

/**
 * Format an FSChange event as `"created+modified ~/Downloads/a.zip"`.
 * @param event - The filesystem change event to summarize.
 * @returns A single-line summary with the home prefix shortened to `~`.
 */
export const describeChange = (event: FSChange): string =>
  `${event.changes.join("+")} ${event.path.replace(/^\/Users\/[^/]+/u, "~")}`;
