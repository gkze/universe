import cliFlagShortAndLong from "#rules/cli-flag-short-and-long";
import { definePlugin } from "@oxlint/plugins";
import moduleCommentStyle from "#rules/module-comment-style";
import noImportExtension from "#rules/no-import-extension";
import splitLongStrings from "#rules/split-long-strings";

// Loaded through `.oxlintrc.json`'s `jsPlugins`; rules are `universe/<name>`.
export default definePlugin({
  meta: { name: "universe" },
  rules: {
    "cli-flag-short-and-long": cliFlagShortAndLong,
    "module-comment-style": moduleCommentStyle,
    "no-import-extension": noImportExtension,
    "split-long-strings": splitLongStrings,
  },
});
