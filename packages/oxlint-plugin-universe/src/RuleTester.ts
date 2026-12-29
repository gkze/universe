import { describe, it } from "node:test";
import { RuleTester } from "oxlint/plugins-dev";

// Node tracks the promises so the callbacks can return void to Oxlint.
RuleTester.describe = (text, method) => {
  void describe(text, method);
};
RuleTester.it = (text, method) => {
  void it(text, method);
};

export { RuleTester } from "oxlint/plugins-dev";
