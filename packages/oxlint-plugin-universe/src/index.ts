import cliFlagShortAndLong from "#rules/cli-flag-short-and-long";
import { definePlugin } from "@oxlint/plugins";
import noImportExtension from "#rules/no-import-extension";

// Loaded through `.oxlintrc.json`'s `jsPlugins`; rules are `universe/<name>`.
export default definePlugin({
  meta: { name: "universe" },
  rules: {
    "cli-flag-short-and-long": cliFlagShortAndLong,
    "no-import-extension": noImportExtension,
  },
});
